# URL Fetcher Service

A NestJS-based service that fetches the content of HTTP URLs asynchronously. Submit URLs via HTTP POST and retrieve results via HTTP GET.

## Features

- Asynchronous URL fetching with job tracking
- Parallel processing with configurable concurrency
- Redirect handling with metadata tracking
- Response size limits and streaming
- SQLite storage with Drizzle ORM
- BullMQ job queue backed by Redis
- Comprehensive error handling

## Prerequisites

- Node.js 22+ or Docker
- Redis (for job queue)

## Quick Start

### Using Docker (Recommended)

```bash
# Start Redis + App
npm run docker:up

# Run demo
npm run demo

# Stop
npm run docker:down
```

### Local Development

```bash
# Install dependencies
npm install

# Start Redis (for E2E tests)
npm run docker:e2e:up

# Start the server in development mode
npm run start:dev

# Run demo
npm run demo
```

The server runs on `http://localhost:3000` by default.

## API Usage

### Submit URLs for Fetching

```bash
curl -X POST http://localhost:3000/urls \
  -H "Content-Type: application/json" \
  -d '{"urls": ["https://example.com", "https://httpbin.org/get"]}'
```

**Response (202 Accepted):**
```json
{
  "jobId": "550e8400-e29b-41d4-a716-446655440000"
}
```

### Get Job Results

```bash
curl http://localhost:3000/urls/550e8400-e29b-41d4-a716-446655440000
```

**Response:**
```json
{
  "jobId": "550e8400-e29b-41d4-a716-446655440000",
  "status": "COMPLETED",
  "urls": ["https://example.com", "https://httpbin.org/get"],
  "results": [
    {
      "url": "https://example.com",
      "status": "SUCCESS",
      "httpStatus": 200,
      "responseBody": "<!doctype html>...",
      "responseHeaders": { "content-type": "text/html" },
      "duration": 245,
      "fetchedAt": "2024-01-15T10:30:00.000Z",
      "finalUrl": "https://example.com/",
      "wasRedirected": false
    }
  ],
  "submittedAt": "2024-01-15T10:29:59.000Z",
  "startedAt": "2024-01-15T10:29:59.100Z",
  "completedAt": "2024-01-15T10:30:00.500Z",
  "totalUrls": 2,
  "successCount": 2,
  "failedCount": 0,
  "totalDuration": 1400
}
```

### Health Check

```bash
curl http://localhost:3000/health
```

## Job Status Values

| Status | Description |
|--------|-------------|
| `PENDING` | Job created, URLs queued for processing |
| `PROCESSING` | At least one URL is being fetched |
| `COMPLETED` | All URLs fetched, at least one succeeded |
| `FAILED` | All URLs failed or queue error occurred |

## Configuration

Environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP server port |
| `DATABASE_PATH` | `./data/jobs.sqlite` | SQLite database file path |
| `REDIS_HOST` | `localhost` | Redis server hostname |
| `REDIS_PORT` | `6379` | Redis server port |
| `QUEUE_CONCURRENCY` | `50` | Number of parallel URL fetch workers |
| `QUEUE_MAX_PENDING` | `10000` | Maximum pending jobs before rejecting new submissions |

## Architecture

```
POST /urls
    │
    ▼
┌─────────────────┐
│  UrlsService    │ ─── Creates job in SQLite
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   BullMQ Queue  │ ─── Each URL queued as separate job
└────────┬────────┘
         │
         ▼ (parallel workers)
┌─────────────────┐
│UrlFetchProcessor│ ─── Fetches URL, saves result
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│JobStorageService│ ─── Atomic completion detection
└─────────────────┘
```

**Key Services:**

- `UrlsService` - Orchestration: creates jobs, queues URLs
- `UrlFetchProcessor` - BullMQ worker: processes individual URLs
- `JobStorageService` - Database operations with atomic counters
- `UrlFetcherService` - HTTP fetching with timeout/size limits

## Running Tests

```bash
# Unit tests
npm test

# E2E tests (requires Redis)
npm run docker:e2e:up
npm run test:e2e
npm run docker:e2e:down

# Test coverage
npm run test:cov
```

## Development

```bash
# Watch mode
npm run start:dev

# Lint
npm run lint

# Format
npm run format

# Database Studio GUI
npm run db:studio
```

## Error Handling

- **Redirects**: Automatically followed, metadata tracked (`finalUrl`, `wasRedirected`)
- **Timeouts**: Requests timeout after 30 seconds
- **Large responses**: Streamed and truncated at 1MB to prevent memory exhaustion
- **Queue unavailable**: Returns 503, job marked as FAILED (not orphaned)
- **Backpressure**: Returns 503 when pending jobs exceed limit

## A real production service

- I would use a proper Database such as Postgres or MySQL.
- I would not save the response blob to the DB, but write it to a blob storage (eg. S3) and store in the DB a key/path to the blob.
  - Currently I am trimming the size of the response body I am keeping in the database currently, but I would be able to have a significantly higher limit in a blob storage.