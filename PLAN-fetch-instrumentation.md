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

## Root Cause Hypotheses for Slow Fetches

1. **Network-level delays**: DNS, TCP, TLS negotiation
2. **Target server delays**: Slow TTFB from origin servers
3. **Queue bottlenecks**: Jobs waiting too long before being picked up
4. **Database contention**: SQLite writes blocking under load
5. **Concurrency saturation**: Worker pool exhausted

---

## Implementation Plan

### Phase 1: Granular HTTP Timing Metrics

**File**: `src/urls/url-fetcher.service.ts`

**Goal**: Capture detailed timing breakdown for each HTTP request

**Changes**:
1. Add a `FetchTimingMetrics` interface to capture:
   ```typescript
   interface FetchTimingMetrics {
     dnsLookupMs?: number;      // DNS resolution time
     tcpConnectMs?: number;     // TCP connection establishment
     tlsHandshakeMs?: number;   // TLS negotiation (if HTTPS)
     ttfbMs?: number;           // Time to first byte
     contentDownloadMs?: number; // Body download time
     totalMs: number;           // Total request time
   }
   ```

2. **Implementation approach**:
   - Node.js native `fetch` doesn't expose these timings directly
   - **Option A**: Use `undici` diagnostics channel (Node.js 18+) for timing events
   - **Option B**: Use custom DNS lookup + socket events via `http`/`https` modules
   - **Recommended**: Use `undici` since it's Node.js's built-in fetch implementation

3. Update `UrlResult` model to include `timingMetrics` field

4. Store timing breakdown in database for analysis

**Estimated complexity**: Medium

---

### Phase 2: Queue Wait Time Tracking

**Files**:
- `src/urls/urls.service.ts`
- `src/urls/url-fetch.processor.ts`
- `src/urls/dto/url-fetch-job-data.dto.ts`

**Goal**: Measure time between job submission and actual processing start

**Changes**:
1. Add `queuedAt` timestamp to `UrlFetchJobDataDto`:
   ```typescript
   class UrlFetchJobDataDto {
     // existing fields...
     queuedAt: number; // Unix timestamp when added to queue
   }
   ```

2. In `UrlFetchProcessor.process()`, calculate queue wait time:
   ```typescript
   const queueWaitMs = Date.now() - job.data.queuedAt;
   ```

3. Include `queueWaitMs` in result metrics

4. Add logging for queue wait times exceeding threshold (e.g., > 5s)

**Estimated complexity**: Low

---

### Phase 3: Database Operation Timing

**File**: `src/urls/job-storage.service.ts`

**Goal**: Track time spent in database operations

**Changes**:
1. Wrap key operations with timing:
   - `createJob()` - job creation time
   - `saveResultAndCheckCompletion()` - result save + atomic counter update
   - `finalizeJob()` - job finalization time

2. Add a `DatabaseMetrics` helper:
   ```typescript
   async trackDbOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
     const start = performance.now();
     try {
       return await operation();
     } finally {
       const durationMs = performance.now() - start;
       // Log/emit metric
     }
   }
   ```

3. Log warnings for operations exceeding thresholds:
   - `createJob()` > 100ms
   - `saveResultAndCheckCompletion()` > 200ms
   - `finalizeJob()` > 100ms

**Estimated complexity**: Low

---

### Phase 4: Structured Logging with Context

**Files**: All service files

**Goal**: Enable correlation and filtering of slow operations

**Changes**:
1. Add a `LogContext` interface:
   ```typescript
   interface LogContext {
     jobId: string;
     url?: string;
     urlIndex?: number;
     traceId?: string;
   }
   ```

2. Implement structured log format:
   ```json
   {
     "timestamp": "2024-01-15T10:30:00.000Z",
     "level": "warn",
     "message": "Slow fetch detected",
     "context": {
       "jobId": "abc-123",
       "url": "https://slow-site.com",
       "durationMs": 15000,
       "timingBreakdown": {
         "dnsLookupMs": 2000,
         "tcpConnectMs": 500,
         "tlsHandshakeMs": 800,
         "ttfbMs": 10000,
         "contentDownloadMs": 1700
       }
     }
   }
   ```

3. Configure log level threshold for auto-logging slow operations

**Estimated complexity**: Medium

---

### Phase 5: Prometheus Metrics Export (Optional)

**New file**: `src/metrics/metrics.module.ts`

**Goal**: Enable time-series analysis and alerting

**Metrics to export**:
```
# Histograms
url_fetch_duration_seconds{status="success|failed"}
url_fetch_dns_duration_seconds
url_fetch_ttfb_seconds
url_fetch_download_seconds
queue_wait_duration_seconds
db_operation_duration_seconds{operation="create|save|finalize"}

# Gauges
queue_depth{status="waiting|active"}
active_jobs_count

# Counters
url_fetch_total{status="success|failed"}
url_fetch_errors_total{error_type="timeout|dns|connection|http"}
```

**Implementation**:
1. Install `@willsoto/nestjs-prometheus` or `prom-client`
2. Create metrics service with histogram/counter definitions
3. Instrument existing services to record metrics
4. Add `/metrics` endpoint

**Estimated complexity**: Medium-High

---

### Phase 6: Slow Fetch Detection & Alerting

**New file**: `src/urls/slow-fetch.detector.ts`

**Goal**: Proactively identify and log slow fetches with diagnostic info

**Implementation**:
```typescript
@Injectable()
export class SlowFetchDetector {
  private readonly SLOW_THRESHOLD_MS = 5000;

  analyzeAndLog(url: string, result: UrlResult, timing: FetchTimingMetrics): void {
    if (timing.totalMs < this.SLOW_THRESHOLD_MS) return;

    const diagnosis = this.diagnose(timing);
    this.logger.warn({
      message: 'Slow fetch detected',
      url,
      totalMs: timing.totalMs,
      diagnosis,
      breakdown: timing,
    });
  }

  private diagnose(timing: FetchTimingMetrics): string {
    if (timing.dnsLookupMs > 2000) return 'DNS_SLOW';
    if (timing.ttfbMs > 3000) return 'SERVER_SLOW';
    if (timing.contentDownloadMs > 2000) return 'DOWNLOAD_SLOW';
    if (timing.tlsHandshakeMs > 1000) return 'TLS_SLOW';
    return 'UNKNOWN';
  }
}
```

**Estimated complexity**: Low

---

## Recommended Implementation Order

| Priority | Phase | Impact | Effort |
|----------|-------|--------|--------|
| **1** | Phase 2: Queue Wait Time | High | Low |
| **2** | Phase 3: DB Operation Timing | High | Low |
| **3** | Phase 1: HTTP Timing Metrics | Very High | Medium |
| **4** | Phase 6: Slow Fetch Detection | High | Low |
| **5** | Phase 4: Structured Logging | Medium | Medium |
| **6** | Phase 5: Prometheus Metrics | Medium | Medium-High |

---

## Quick Wins (Can Implement First)

### 1. Queue Wait Time (30 min)
- Add timestamp to job data when queuing
- Log queue wait in processor
- Immediate visibility into queue delays

### 2. DB Operation Timing (30 min)
- Wrap operations with `performance.now()`
- Log slow operations
- Identify SQLite bottlenecks

### 3. Slow Fetch Threshold Logging (15 min)
- Add conditional logging for fetches > 5s
- Include URL and duration
- Quick visibility without schema changes

---

## Data Model Changes

### Option A: Extend `url_results` Table (Recommended for Phase 1)
```sql
ALTER TABLE url_results ADD COLUMN timing_metrics TEXT; -- JSON blob
```

### Option B: Separate Metrics Table (For Phase 5)
```sql
CREATE TABLE fetch_metrics (
  id INTEGER PRIMARY KEY,
  result_id INTEGER REFERENCES url_results(id),
  dns_lookup_ms INTEGER,
  tcp_connect_ms INTEGER,
  tls_handshake_ms INTEGER,
  ttfb_ms INTEGER,
  content_download_ms INTEGER,
  queue_wait_ms INTEGER,
  db_write_ms INTEGER
);
```

---

## Success Criteria

After implementation, we should be able to answer:

1. **Where is time being spent?** - Detailed breakdown per request
2. **Is the queue backing up?** - Queue wait time metrics
3. **Is the database a bottleneck?** - DB operation timing
4. **Which URLs are slow?** - Per-URL timing with diagnosis
5. **What type of slowness?** - DNS/TTFB/Download categorization

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Increased logging volume | Use sampling for detailed timing (e.g., 10% of requests) |
| Storage overhead for metrics | Use JSON blob with TTL cleanup policy |
| Performance impact of timing | Use `performance.now()` (sub-microsecond overhead) |
| Undici diagnostics complexity | Start with simple timing, add granular later |

---

## Next Steps

1. Review and approve this plan
2. Start with Quick Wins for immediate visibility
3. Implement Phase 1 (HTTP timing) with undici diagnostics
4. Iterate based on findings from initial instrumentation
