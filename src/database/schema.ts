import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { relations } from 'drizzle-orm';
import { JobStatus, UrlFetchStatus } from '../urls/models/fetch-job.entity';
import { FETCH_CONFIG } from '../urls/constants';

/**
 * Fetch Jobs table - stores job metadata and status
 *
 * Stats (totalUrls, successCount, failedCount) are computed from urlResults
 * to maintain a single source of truth and avoid data races.
 */
export const fetchJobs = sqliteTable('fetch_jobs', {
  jobId: text('job_id').primaryKey(),
  status: text('status').$type<JobStatus>().notNull(),
  urls: text('urls', { mode: 'json' }).$type<string[]>().notNull(),
  submittedAt: integer('submitted_at', { mode: 'timestamp' }).notNull(),
  startedAt: integer('started_at', { mode: 'timestamp' }),
  completedAt: integer('completed_at', { mode: 'timestamp' }),
  totalDuration: integer('total_duration'),
  /** Atomic counter for processed URLs - used to detect job completion without race conditions */
  processedCount: integer('processed_count').notNull().default(0),
  /** Job-level error message (e.g., queue unavailable) */
  error: text('error'),
});

/**
 * URL Results table - stores individual fetch results for each URL in a job
 *
 * This is the source of truth for job statistics.
 */
export const urlResults = sqliteTable(
  'url_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: text('job_id')
      .notNull()
      .references(() => fetchJobs.jobId, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    status: text('status').$type<UrlFetchStatus>().notNull(),
    httpStatus: integer('http_status'),
    responseBody: text('response_body', {
      length: FETCH_CONFIG.MAX_RESPONSE_SIZE_IN_BYTES,
    }),
    responseHeaders: text('response_headers', { mode: 'json' }).$type<
      Record<string, string | string[]>
    >(),
    duration: integer('duration'),
    error: text('error'),
    fetchedAt: integer('fetched_at', { mode: 'timestamp' }),
    finalUrl: text('final_url'),
    wasRedirected: integer('was_redirected', { mode: 'boolean' }),
  },
  (table) => [index('idx_url_results_job_id').on(table.jobId)],
);

export const fetchJobsRelations = relations(fetchJobs, ({ many }) => ({
  results: many(urlResults),
}));

export const urlResultsRelations = relations(urlResults, ({ one }) => ({
  job: one(fetchJobs, {
    fields: [urlResults.jobId],
    references: [fetchJobs.jobId],
  }),
}));

export type FetchJobRecord = typeof fetchJobs.$inferSelect;
export type NewFetchJobRecord = typeof fetchJobs.$inferInsert;
export type UrlResultRecord = typeof urlResults.$inferSelect;
export type NewUrlResultRecord = typeof urlResults.$inferInsert;
