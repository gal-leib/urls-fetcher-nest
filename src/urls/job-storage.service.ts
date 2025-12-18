import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import retry from 'async-retry';
import { DATABASE_CONNECTION, fetchJobs, urlResults } from '../database';
import type {
  DatabaseConnection,
  FetchJobRecord,
  UrlResultRecord,
} from '../database';
import {
  FetchJob,
  JobStatus,
  UrlResult,
  UrlFetchStatus,
} from './models/fetch-job.entity';

type JobWithResults = FetchJobRecord & {
  results: UrlResultRecord[];
};

@Injectable()
export class JobStorageService {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DatabaseConnection,
  ) {}

  /**
   * Creates a new job in the database
   */
  async createJob(jobId: string, urls: string[]): Promise<void> {
    await this.db.insert(fetchJobs).values({
      jobId,
      status: JobStatus.PENDING,
      urls,
      submittedAt: new Date(),
    });
  }

  /**
   * Retrieves a job with computed statistics from url_results
   */
  async getJob(jobId: string): Promise<FetchJob | undefined> {
    const jobRecord = await this.db.query.fetchJobs.findFirst({
      where: eq(fetchJobs.jobId, jobId),
      with: {
        results: true,
      },
    });

    if (!jobRecord) {
      return undefined;
    }

    return this.mapToFetchJob(jobRecord);
  }

  /**
   * Updates job status, timestamps, and optionally error message
   */
  async updateJobStatus(
    jobId: string,
    status: JobStatus,
    options?: {
      startedAt?: Date;
      completedAt?: Date;
      totalDuration?: number;
      error?: string;
    },
  ): Promise<void> {
    await this.db
      .update(fetchJobs)
      .set({
        status,
        ...options,
      })
      .where(eq(fetchJobs.jobId, jobId));
  }

  /**
   * Saves a single URL result and checks if all URLs for the job are complete.
   * Uses atomic counter increment to prevent race conditions.
   * Returns true if this call caused the job to complete (exactly one worker will get true).
   *
   * Includes retry logic for SQLITE_BUSY errors since LibSQL's transaction
   * implementation doesn't respect busy_timeout PRAGMA.
   */
  async saveResultAndCheckCompletion(
    jobId: string,
    result: UrlResult,
    totalUrls: number,
  ): Promise<boolean> {
    return retry(
      async (bail) => {
        try {
          return await this.db.transaction(async (tx) => {
            await tx.insert(urlResults).values({
              jobId,
              url: result.url,
              status: result.status,
              httpStatus: result.httpStatus,
              responseBody: result.responseBody,
              responseHeaders: result.responseHeaders,
              duration: result.duration,
              error: result.error,
              fetchedAt: result.fetchedAt,
              finalUrl: result.finalUrl,
              wasRedirected: result.wasRedirected,
            });

            const [updated] = await tx
              .update(fetchJobs)
              .set({ processedCount: sql`processed_count + 1` })
              .where(eq(fetchJobs.jobId, jobId))
              .returning({ processedCount: fetchJobs.processedCount });

            return (updated?.processedCount ?? 0) >= totalUrls;
          });
        } catch (error) {
          const isBusy =
            error instanceof Error &&
            (error.message.includes('SQLITE_BUSY') ||
              error.message.includes('database is locked'));
          if (!isBusy) {
            bail(error as Error); // Don't retry non-busy errors
          }
          throw error;
        }
      },
      { retries: 10, minTimeout: 50 },
    );
  }

  /**
   * Finalizes a job by calculating success/fail counts and marking as COMPLETED or FAILED.
   * Uses atomic status guard to ensure idempotency - only succeeds if job is still PROCESSING or PENDING.
   * Accepts PENDING to handle edge case where updateJobStatus(PROCESSING) failed after successful queueing.
   * Returns true if this call finalized the job, false if already finalized.
   */
  async finalizeJob(jobId: string): Promise<boolean> {
    // Get all results for this job
    const results = await this.db
      .select({
        status: urlResults.status,
      })
      .from(urlResults)
      .where(eq(urlResults.jobId, jobId));

    const successCount = results.filter(
      (r) => r.status === UrlFetchStatus.SUCCESS,
    ).length;

    // COMPLETED if at least one success, otherwise FAILED
    const finalStatus =
      successCount > 0 ? JobStatus.COMPLETED : JobStatus.FAILED;

    // Get the job to calculate duration from startedAt
    const [job] = await this.db
      .select({
        startedAt: fetchJobs.startedAt,
      })
      .from(fetchJobs)
      .where(eq(fetchJobs.jobId, jobId));

    const startedAt = job?.startedAt;
    const completedAt = new Date();
    const totalDuration = startedAt
      ? completedAt.getTime() - startedAt.getTime()
      : undefined;

    // ATOMIC: Only update if still PROCESSING or PENDING (idempotent)
    // Accepts PENDING to handle edge case where updateJobStatus(PROCESSING) failed
    // This ensures only one worker can finalize the job
    const result = await this.db
      .update(fetchJobs)
      .set({
        status: finalStatus,
        completedAt,
        totalDuration,
      })
      .where(
        and(
          eq(fetchJobs.jobId, jobId),
          inArray(fetchJobs.status, [JobStatus.PROCESSING, JobStatus.PENDING]),
        ),
      );

    // Return true if we were the one to finalize (rowsAffected === 1)
    return (result.rowsAffected ?? 0) === 1;
  }

  /**
   * Maps database records to the FetchJob entity with computed statistics
   */
  private mapToFetchJob(jobRecord: JobWithResults): FetchJob {
    const results: UrlResult[] = jobRecord.results.map((r) => ({
      url: r.url,
      status: r.status,
      httpStatus: r.httpStatus ?? undefined,
      responseBody: r.responseBody ?? undefined,
      responseHeaders: r.responseHeaders ?? undefined,
      duration: r.duration ?? undefined,
      error: r.error ?? undefined,
      fetchedAt: r.fetchedAt ?? undefined,
      finalUrl: r.finalUrl ?? undefined,
      wasRedirected: r.wasRedirected ?? undefined,
    }));

    // Compute statistics from results (single source of truth)
    const successCount = results.filter(
      (r) => r.status === UrlFetchStatus.SUCCESS,
    ).length;
    const failedCount = results.filter(
      (r) => r.status === UrlFetchStatus.FAILED,
    ).length;

    return {
      jobId: jobRecord.jobId,
      status: jobRecord.status,
      urls: jobRecord.urls,
      results,
      submittedAt: jobRecord.submittedAt,
      startedAt: jobRecord.startedAt ?? undefined,
      completedAt: jobRecord.completedAt ?? undefined,
      totalUrls: jobRecord.urls.length,
      successCount,
      failedCount,
      totalDuration: jobRecord.totalDuration ?? undefined,
      error: jobRecord.error ?? undefined,
    };
  }
}
