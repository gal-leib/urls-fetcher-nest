# Plan: Adding Instrumentation for Slow Fetch Diagnosis

## Problem Statement

Despite having CPU and memory metrics, slow fetches are being observed. The current instrumentation captures overall duration but lacks granularity to identify **where** in the fetch pipeline the slowness occurs.

## Current Instrumentation Gaps

| What We Have | What's Missing |
|--------------|----------------|
| Per-URL total duration | DNS resolution time |
| Job-level duration | TCP connection time |
| Queue health (waiting/active) | TLS handshake time |
| Success/failure counts | Time to first byte (TTFB) |
| | Content download time |
| | Queue wait time (job queued → processing started) |
| | Database write latency |
| | Redis queue latency |
| | Distributed tracing / correlation IDs |

## Root Cause Hypotheses for Slow Fetches

1. **Network-level delays**: DNS, TCP, TLS negotiation
2. **Target server delays**: Slow TTFB from origin servers
3. **Queue bottlenecks**: Jobs waiting too long before being picked up
4. **Database contention**: SQLite writes blocking under load
5. **Concurrency saturation**: Worker pool exhausted

---

## Recommended Approach: OpenTelemetry

**OpenTelemetry (OTel)** is the industry-standard observability framework and should be the primary instrumentation approach for this service. It provides:

- **Auto-instrumentation** for HTTP, database, and queue operations
- **Standardized semantic conventions** for metric/span naming
- **Distributed tracing** with trace/span IDs for correlation
- **Backend flexibility** - export to Jaeger, Zipkin, Datadog, Grafana Tempo, Prometheus, etc.
- **Low overhead** - production-ready performance

### Why OpenTelemetry Over Custom Instrumentation

| Aspect | Custom Instrumentation | OpenTelemetry |
|--------|----------------------|---------------|
| HTTP timing breakdown | Manual undici diagnostics | Auto via `@opentelemetry/instrumentation-undici` |
| Database spans | Manual wrapping | Auto via `@opentelemetry/instrumentation-better-sqlite3` |
| Redis/BullMQ spans | Manual wrapping | Auto via `@opentelemetry/instrumentation-ioredis` |
| Trace correlation | Build from scratch | Built-in trace context propagation |
| Metric export | Custom `/metrics` endpoint | Standard OTLP exporters |
| Maintenance burden | High | Low (community maintained) |

---

## Implementation Plan

### Phase 1: OpenTelemetry SDK Setup

**New files**:
- `src/telemetry/telemetry.module.ts`
- `src/telemetry/tracing.ts` (SDK initialization)

**Dependencies to install**:
```bash
npm install @opentelemetry/sdk-node \
  @opentelemetry/api \
  @opentelemetry/auto-instrumentations-node \
  @opentelemetry/exporter-trace-otlp-http \
  @opentelemetry/exporter-metrics-otlp-http \
  @opentelemetry/resources \
  @opentelemetry/semantic-conventions
```

**Implementation** (`src/telemetry/tracing.ts`):
```typescript
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

const sdk = new NodeSDK({
  resource: new Resource({
    [ATTR_SERVICE_NAME]: 'urls-fetcher',
    [ATTR_SERVICE_VERSION]: '1.0.0',
  }),
  traceExporter: new OTLPTraceExporter({
    url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces',
  }),
  metricReader: new OTLPMetricExporter({
    url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/metrics',
  }),
  instrumentations: [
    getNodeAutoInstrumentations({
      // Enable HTTP client instrumentation (captures fetch/undici)
      '@opentelemetry/instrumentation-undici': { enabled: true },
      '@opentelemetry/instrumentation-http': { enabled: true },
      // Enable Redis instrumentation (for BullMQ)
      '@opentelemetry/instrumentation-ioredis': { enabled: true },
      // NestJS framework instrumentation
      '@opentelemetry/instrumentation-nestjs-core': { enabled: true },
    }),
  ],
});

export function initTelemetry() {
  sdk.start();
  process.on('SIGTERM', () => sdk.shutdown());
}
```

**Bootstrap** (`src/main.ts`):
```typescript
// Must be first import!
import { initTelemetry } from './telemetry/tracing';
initTelemetry();

import { NestFactory } from '@nestjs/core';
// ... rest of bootstrap
```

**What this provides automatically**:
- ✅ HTTP client spans with timing breakdown (DNS, connect, TLS, TTFB)
- ✅ Redis/BullMQ operation spans
- ✅ NestJS controller/service spans
- ✅ Trace context propagation
- ✅ Error capture and stack traces

**Estimated effort**: 2-3 hours

---

### Phase 2: Custom Spans for Business Logic

**Goal**: Add application-specific spans for queue wait time and job lifecycle

**File**: `src/urls/url-fetch.processor.ts`

```typescript
import { trace, SpanStatusCode } from '@opentelemetry/api';

const tracer = trace.getTracer('urls-fetcher');

@Processor(QUEUE_NAME)
export class UrlFetchProcessor {
  async process(job: Job<UrlFetchJobDataDto>): Promise<void> {
    const queueWaitMs = Date.now() - job.data.queuedAt;

    return tracer.startActiveSpan('process-url-fetch', async (span) => {
      span.setAttributes({
        'job.id': job.data.jobId,
        'job.url': job.data.url,
        'job.queue_wait_ms': queueWaitMs,
      });

      try {
        const result = await this.urlFetcherService.fetchUrl(job.data.url);
        span.setAttributes({
          'fetch.status': result.status,
          'fetch.http_status': result.httpStatus,
          'fetch.duration_ms': result.duration,
        });
        span.setStatus({ code: SpanStatusCode.OK });
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
        span.recordException(error);
        throw error;
      } finally {
        span.end();
      }
    });
  }
}
```

**File**: `src/urls/urls.service.ts` - Add `queuedAt` timestamp:
```typescript
await this.urlQueue.add('fetch-url', {
  jobId,
  url,
  urlIndex: index,
  totalUrls: urls.length,
  queuedAt: Date.now(),  // Add this
});
```

**Estimated effort**: 1-2 hours

---

### Phase 3: Custom Metrics for Business KPIs

**Goal**: Export application-specific metrics via OTel Metrics API

**File**: `src/telemetry/metrics.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { metrics, ValueType } from '@opentelemetry/api';

@Injectable()
export class MetricsService {
  private meter = metrics.getMeter('urls-fetcher');

  // Histograms for latency distribution
  public fetchDuration = this.meter.createHistogram('url_fetch_duration', {
    description: 'URL fetch duration in milliseconds',
    unit: 'ms',
    valueType: ValueType.DOUBLE,
  });

  public queueWaitDuration = this.meter.createHistogram('queue_wait_duration', {
    description: 'Time spent waiting in queue',
    unit: 'ms',
    valueType: ValueType.DOUBLE,
  });

  public dbOperationDuration = this.meter.createHistogram('db_operation_duration', {
    description: 'Database operation duration',
    unit: 'ms',
    valueType: ValueType.DOUBLE,
  });

  // Counters
  public fetchTotal = this.meter.createCounter('url_fetch_total', {
    description: 'Total URL fetches',
  });

  public fetchErrors = this.meter.createCounter('url_fetch_errors', {
    description: 'URL fetch errors by type',
  });
}
```

**Usage in services**:
```typescript
// In UrlFetchProcessor
this.metricsService.queueWaitDuration.record(queueWaitMs, {
  'job.id': jobId,
});

this.metricsService.fetchDuration.record(result.duration, {
  'status': result.status,
  'http_status': String(result.httpStatus),
});

// In JobStorageService
const start = performance.now();
await this.db.insert(...);
this.metricsService.dbOperationDuration.record(performance.now() - start, {
  'operation': 'save_result',
});
```

**Estimated effort**: 2 hours

---

### Phase 4: Observability Backend Setup

**Option A: Local Development (Docker Compose)**

```yaml
# docker-compose.observability.yml
services:
  jaeger:
    image: jaegertracing/all-in-one:latest
    ports:
      - "16686:16686"  # UI
      - "4318:4318"    # OTLP HTTP
    environment:
      - COLLECTOR_OTLP_ENABLED=true

  prometheus:
    image: prom/prometheus:latest
    ports:
      - "9090:9090"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml

  grafana:
    image: grafana/grafana:latest
    ports:
      - "3001:3000"
    environment:
      - GF_AUTH_ANONYMOUS_ENABLED=true
```

**Option B: Cloud/Production**
- **Grafana Cloud**: Free tier available, supports OTLP
- **Datadog**: OTel collector integration
- **AWS X-Ray**: Via OTel collector
- **Honeycomb**: Native OTLP support

**Estimated effort**: 1-2 hours

---

### Phase 5: Slow Fetch Alerting

**Goal**: Create alerts based on OTel metrics

**Grafana Alert Example**:
```yaml
# Alert when P95 fetch duration > 10s
- alert: SlowFetchP95
  expr: histogram_quantile(0.95, rate(url_fetch_duration_bucket[5m])) > 10000
  for: 5m
  labels:
    severity: warning
  annotations:
    summary: "High P95 fetch latency detected"
```

**Jaeger Trace Analysis**:
- Filter traces by `duration > 5s`
- Group by `http.url` to find slow domains
- Analyze span breakdown (DNS, connect, TTFB)

---

## Environment Configuration

```bash
# .env additions
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_SERVICE_NAME=urls-fetcher
OTEL_LOG_LEVEL=info

# Optional: sampling for high-volume production
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.1  # 10% sampling
```

---

## What You'll See in Traces

After implementation, each URL fetch will produce a trace like:

```
Trace: urls-fetcher
├── POST /urls (NestJS controller) [2ms]
│   └── UrlsService.submitFetchJob [1ms]
│       └── JobStorageService.createJob [5ms]
│           └── SQLite INSERT [3ms]
│
└── process-url-fetch (BullMQ worker) [1,250ms]
    ├── queue_wait_ms: 150ms (attribute)
    ├── fetch GET https://example.com [1,100ms]
    │   ├── dns.lookup [50ms]
    │   ├── tcp.connect [30ms]
    │   ├── tls.handshake [80ms]
    │   ├── http.request [800ms]  ← TTFB
    │   └── http.response [140ms] ← Download
    └── JobStorageService.saveResult [45ms]
        └── SQLite INSERT [40ms]
```

---

## Implementation Order

| Priority | Phase | What It Provides | Effort |
|----------|-------|------------------|--------|
| **1** | Phase 1: OTel SDK Setup | Auto HTTP/Redis/NestJS instrumentation | 2-3h |
| **2** | Phase 2: Custom Spans | Queue wait time, job context | 1-2h |
| **3** | Phase 4: Backend Setup | Visualization in Jaeger/Grafana | 1-2h |
| **4** | Phase 3: Custom Metrics | Business KPIs, histograms | 2h |
| **5** | Phase 5: Alerting | Proactive slow fetch detection | 1h |

**Total estimated effort**: 7-10 hours

---

## Quick Win: Queue Wait Time (No OTel)

If you want immediate visibility before full OTel setup:

**File**: `src/urls/dto/url-fetch-job-data.dto.ts`
```typescript
export class UrlFetchJobDataDto {
  // ... existing fields
  queuedAt: number;
}
```

**File**: `src/urls/urls.service.ts`
```typescript
await this.urlQueue.add('fetch-url', {
  ...jobData,
  queuedAt: Date.now(),
});
```

**File**: `src/urls/url-fetch.processor.ts`
```typescript
const queueWaitMs = Date.now() - job.data.queuedAt;
if (queueWaitMs > 5000) {
  this.logger.warn(`High queue wait time: ${queueWaitMs}ms for job ${job.data.jobId}`);
}
```

---

## Success Criteria

After implementation, we should be able to answer:

1. **Where is time being spent?** → Trace span breakdown (DNS/TCP/TLS/TTFB/download)
2. **Is the queue backing up?** → `queue_wait_duration` histogram
3. **Is the database a bottleneck?** → SQLite spans in traces
4. **Which URLs are slow?** → Filter traces by duration, group by URL
5. **What type of slowness?** → Span attributes show DNS vs server vs download

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| OTel SDK overhead | Negligible (<1% CPU), well-benchmarked in production |
| High trace volume | Use sampling (10% in production) |
| Backend costs | Start with free Jaeger/Grafana; sample aggressively |
| Learning curve | OTel has excellent docs and NestJS examples |

---

## Alternative: Hybrid Approach

If OTel feels like too much initially, you can:

1. **Start with Quick Win** (queue wait logging) - 30 minutes
2. **Add custom timing logs** (structured JSON) - 1-2 hours
3. **Migrate to OTel later** when you need trace correlation

However, **OTel is recommended** because:
- The auto-instrumentation provides more value with less code
- You avoid building/maintaining custom instrumentation
- It's the industry standard your team likely already knows

---

## Next Steps

1. ✅ Review and approve this plan
2. Install OTel dependencies
3. Create `src/telemetry/tracing.ts` with SDK setup
4. Run with Jaeger locally to verify traces
5. Add custom spans for queue wait time
6. Iterate based on trace analysis findings
