import { Test, TestingModule } from '@nestjs/testing';
import { JobStorageService } from './job-storage.service';
import { JobStatus, UrlFetchStatus } from './models/fetch-job.entity';
import { DATABASE_CONNECTION } from '../database';
import {
  createTestDatabase,
  cleanupTestDatabase,
  TestDatabase,
} from '../../test/utils/test-database';

describe('JobStorageService', () => {
  let service: JobStorageService;
  let testDb: TestDatabase;

  beforeEach(async () => {
    testDb = await createTestDatabase('job-storage');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JobStorageService,
        {
          provide: DATABASE_CONNECTION,
          useValue: testDb.db,
        },
      ],
    }).compile();

    service = module.get<JobStorageService>(JobStorageService);
  });

  afterEach(() => {
    cleanupTestDatabase(testDb);
  });

  describe('createJob', () => {
    it('should create a job', async () => {
      await service.createJob('test-job-1', ['https://example.com']);

      const job = await service.getJob('test-job-1');
      expect(job).toBeDefined();
      expect(job?.jobId).toBe('test-job-1');
      expect(job?.status).toBe(JobStatus.PENDING);
      expect(job?.urls).toEqual(['https://example.com']);
      expect(job?.totalUrls).toBe(1);
      expect(job?.successCount).toBe(0);
      expect(job?.failedCount).toBe(0);
    });
  });

  describe('getJob', () => {
    it('should return a job by ID with results', async () => {
      await service.createJob('test-job-1', ['https://example.com']);
      await service.saveResultAndCheckCompletion(
        'test-job-1',
        {
          url: 'https://example.com',
          status: UrlFetchStatus.SUCCESS,
          httpStatus: 200,
          fetchedAt: new Date(),
        },
        1,
      );

      const job = await service.getJob('test-job-1');
      expect(job).toBeDefined();
      expect(job?.results).toHaveLength(1);
      expect(job?.results[0].status).toBe(UrlFetchStatus.SUCCESS);
      expect(job?.successCount).toBe(1);
      expect(job?.failedCount).toBe(0);
    });

    it('should return undefined if job does not exist', async () => {
      const retrieved = await service.getJob('non-existent');
      expect(retrieved).toBeUndefined();
    });

    it('should compute statistics from results', async () => {
      const urls = [
        'https://example1.com',
        'https://example2.com',
        'https://example3.com',
      ];
      await service.createJob('test-job-1', urls);

      await service.saveResultAndCheckCompletion(
        'test-job-1',
        {
          url: 'https://example1.com',
          status: UrlFetchStatus.SUCCESS,
          httpStatus: 200,
          fetchedAt: new Date(),
        },
        urls.length,
      );
      await service.saveResultAndCheckCompletion(
        'test-job-1',
        {
          url: 'https://example2.com',
          status: UrlFetchStatus.SUCCESS,
          httpStatus: 200,
          fetchedAt: new Date(),
        },
        urls.length,
      );
      await service.saveResultAndCheckCompletion(
        'test-job-1',
        {
          url: 'https://example3.com',
          status: UrlFetchStatus.FAILED,
          error: 'Connection timeout',
          fetchedAt: new Date(),
        },
        urls.length,
      );

      const job = await service.getJob('test-job-1');
      expect(job?.totalUrls).toBe(3);
      expect(job?.successCount).toBe(2);
      expect(job?.failedCount).toBe(1);
    });
  });

  describe('updateJobStatus', () => {
    it('should update job status', async () => {
      await service.createJob('test-job-1', ['https://example.com']);
      await service.updateJobStatus('test-job-1', JobStatus.PROCESSING, {
        startedAt: new Date(),
      });

      const job = await service.getJob('test-job-1');
      expect(job?.status).toBe(JobStatus.PROCESSING);
      expect(job?.startedAt).toBeDefined();
    });

    it('should update job with completion info', async () => {
      await service.createJob('test-job-1', ['https://example.com']);
      const completedAt = new Date();

      await service.updateJobStatus('test-job-1', JobStatus.COMPLETED, {
        completedAt,
        totalDuration: 1500,
      });

      const job = await service.getJob('test-job-1');
      expect(job?.status).toBe(JobStatus.COMPLETED);
      expect(job?.completedAt).toBeDefined();
      expect(job?.totalDuration).toBe(1500);
    });

    it('should update job with error message', async () => {
      await service.createJob('test-job-1', ['https://example.com']);

      await service.updateJobStatus('test-job-1', JobStatus.FAILED, {
        error: 'Failed to queue URLs for processing',
      });

      const job = await service.getJob('test-job-1');
      expect(job?.status).toBe(JobStatus.FAILED);
      expect(job?.error).toBe('Failed to queue URLs for processing');
    });
  });

  /**
   * Concurrency Tests
   *
   * These tests verify the atomic counter and status guard work correctly
   * under concurrent access. SQLite's busy_timeout (set in test setup) handles
   * lock contention by waiting rather than failing.
   *
   * What these tests VERIFY:
   * - The atomic counter (UPDATE ... RETURNING) gives each caller a unique value
   * - Exactly one caller sees counter >= totalUrls
   * - The status guard (UPDATE WHERE status=PROCESSING) ensures idempotent finalization
   */
  describe('Concurrency Tests', () => {
    describe('saveResultAndCheckCompletion', () => {
      it('should detect completion exactly once with concurrent calls', async () => {
        const jobId = 'race-test-1';
        const urls = ['http://url1.com', 'http://url2.com'];
        await service.createJob(jobId, urls);
        await service.updateJobStatus(jobId, JobStatus.PROCESSING, {
          startedAt: new Date(),
        });

        const results = urls.map((url) => ({
          url,
          status: UrlFetchStatus.SUCCESS,
          httpStatus: 200,
          fetchedAt: new Date(),
        }));

        const completionResults = await Promise.all(
          results.map((result) =>
            service.saveResultAndCheckCompletion(jobId, result, urls.length),
          ),
        );

        // Atomic counter ensures exactly one caller gets count >= totalUrls
        const completionCount = completionResults.filter(Boolean).length;
        expect(completionCount).toBe(1);
      });

      it('should handle 10 concurrent URL completions', async () => {
        const jobId = 'stress-test';
        const urls = Array.from({ length: 10 }, (_, i) => `http://url${i}.com`);
        await service.createJob(jobId, urls);
        await service.updateJobStatus(jobId, JobStatus.PROCESSING, {
          startedAt: new Date(),
        });

        const results = urls.map((url) => ({
          url,
          status: UrlFetchStatus.SUCCESS,
          httpStatus: 200,
          fetchedAt: new Date(),
        }));

        const completionResults = await Promise.all(
          results.map((result) =>
            service.saveResultAndCheckCompletion(jobId, result, urls.length),
          ),
        );

        const completionCount = completionResults.filter(Boolean).length;
        expect(completionCount).toBe(1);
      });

      it('should persist redirect metadata when saving result', async () => {
        const jobId = 'redirect-test';
        await service.createJob(jobId, ['https://short.url/abc']);
        await service.updateJobStatus(jobId, JobStatus.PROCESSING, {
          startedAt: new Date(),
        });

        await service.saveResultAndCheckCompletion(
          jobId,
          {
            url: 'https://short.url/abc',
            status: UrlFetchStatus.SUCCESS,
            httpStatus: 200,
            fetchedAt: new Date(),
            finalUrl: 'https://destination.com/full-page',
            wasRedirected: true,
          },
          1,
        );

        const job = await service.getJob(jobId);
        expect(job?.results).toHaveLength(1);
        expect(job?.results[0].finalUrl).toBe(
          'https://destination.com/full-page',
        );
        expect(job?.results[0].wasRedirected).toBe(true);
      });
    });

    describe('finalizeJob', () => {
      it('should finalize exactly once with concurrent calls', async () => {
        const jobId = 'race-test-2';
        await service.createJob(jobId, ['http://url1.com']);
        await service.updateJobStatus(jobId, JobStatus.PROCESSING, {
          startedAt: new Date(),
        });
        await service.saveResultAndCheckCompletion(
          jobId,
          {
            url: 'http://url1.com',
            status: UrlFetchStatus.SUCCESS,
            httpStatus: 200,
            fetchedAt: new Date(),
          },
          1,
        );

        // Simulate race: call finalizeJob concurrently from multiple "workers"
        const results = await Promise.all([
          service.finalizeJob(jobId),
          service.finalizeJob(jobId),
          service.finalizeJob(jobId),
        ]);

        // After fix: finalizeJob returns boolean, exactly one should return true
        const successCount = results.filter(Boolean).length;
        expect(successCount).toBe(1);

        // Verify job is in final state
        const job = await service.getJob(jobId);
        expect(job?.status).toBe(JobStatus.COMPLETED);
      });

      it('should finalize job that is still in PENDING status', async () => {
        // This tests the edge case where updateJobStatus(PROCESSING) failed
        // but workers still processed all URLs successfully
        const jobId = 'pending-finalize-test';
        await service.createJob(jobId, ['http://url1.com']);
        // Note: NOT updating to PROCESSING - job stays in PENDING
        await service.saveResultAndCheckCompletion(
          jobId,
          {
            url: 'http://url1.com',
            status: UrlFetchStatus.SUCCESS,
            httpStatus: 200,
            fetchedAt: new Date(),
          },
          1,
        );

        const result = await service.finalizeJob(jobId);

        expect(result).toBe(true);
        const job = await service.getJob(jobId);
        expect(job?.status).toBe(JobStatus.COMPLETED);
      });
    });
  });
});
