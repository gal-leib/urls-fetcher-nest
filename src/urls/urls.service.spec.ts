/* eslint-disable @typescript-eslint/unbound-method */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { UrlsService } from './urls.service';
import { JobStorageService } from './job-storage.service';
import { FetchJob, JobStatus } from './models/fetch-job.entity';
import { URL_FETCH_QUEUE, DEFAULT_QUEUE_MAX_PENDING } from './constants';

describe('UrlsService', () => {
  let service: UrlsService;
  let jobStorage: jest.Mocked<JobStorageService>;
  let mockQueue: { addBulk: jest.Mock; getWaitingCount: jest.Mock };

  beforeEach(async () => {
    mockQueue = {
      addBulk: jest.fn().mockResolvedValue([]),
      getWaitingCount: jest.fn().mockResolvedValue(0),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UrlsService,
        {
          provide: JobStorageService,
          useValue: {
            createJob: jest.fn().mockResolvedValue(undefined),
            getJob: jest.fn().mockResolvedValue(undefined),
            updateJobStatus: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: getQueueToken(URL_FETCH_QUEUE),
          useValue: mockQueue,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(DEFAULT_QUEUE_MAX_PENDING),
          },
        },
      ],
    }).compile();

    service = module.get<UrlsService>(UrlsService);
    jobStorage = module.get(JobStorageService);
  });

  describe('submitFetchJob', () => {
    it('should return a unique job ID for each submission', async () => {
      const result1 = await service.submitFetchJob({
        urls: ['https://example.com'],
      });
      const result2 = await service.submitFetchJob({
        urls: ['https://example.com'],
      });

      expect(result1.jobId).toBeDefined();
      expect(result2.jobId).toBeDefined();
      expect(result1.jobId).not.toBe(result2.jobId);
    });

    it('should accept single URL submissions', async () => {
      const result = await service.submitFetchJob({
        urls: ['https://example.com'],
      });

      expect(result).toHaveProperty('jobId');
      expect(typeof result.jobId).toBe('string');
      expect(result.jobId.length).toBeGreaterThan(0);
    });

    it('should accept multiple URL submissions', async () => {
      const urls = [
        'https://example1.com',
        'https://example2.com',
        'https://example3.com',
      ];

      const result = await service.submitFetchJob({ urls });

      expect(result).toHaveProperty('jobId');
      // Verify all URLs were queued
      expect(mockQueue.addBulk).toHaveBeenCalledTimes(1);
      expect(mockQueue.addBulk).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            data: expect.objectContaining({ url: 'https://example1.com' }),
          }),
          expect.objectContaining({
            data: expect.objectContaining({ url: 'https://example2.com' }),
          }),
          expect.objectContaining({
            data: expect.objectContaining({ url: 'https://example3.com' }),
          }),
        ]),
      );
    });

    it('should throw ServiceUnavailableException when queue is unavailable', async () => {
      mockQueue.addBulk.mockRejectedValue(new Error('Redis connection failed'));

      await expect(
        service.submitFetchJob({ urls: ['https://example.com'] }),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('should mark job as failed when queueing fails', async () => {
      mockQueue.addBulk.mockRejectedValue(new Error('Redis connection failed'));

      await expect(
        service.submitFetchJob({ urls: ['https://example.com'] }),
      ).rejects.toThrow();

      // Job should be marked as FAILED so it doesn't appear stuck
      expect(jobStorage.updateJobStatus).toHaveBeenCalledWith(
        expect.any(String),
        JobStatus.FAILED,
        expect.objectContaining({ error: expect.any(String) }),
      );
    });

    it('should succeed even if status update fails after successful queueing', async () => {
      // Status update to PROCESSING fails, but queueing succeeded
      jobStorage.updateJobStatus.mockRejectedValue(
        new Error('DB connection failed'),
      );

      const result = await service.submitFetchJob({
        urls: ['https://example.com'],
      });

      // Should still return jobId - the job is queued and will be processed
      expect(result).toHaveProperty('jobId');
      expect(typeof result.jobId).toBe('string');
    });

    describe('backpressure handling', () => {
      it('should reject submissions when queue is at capacity', async () => {
        mockQueue.getWaitingCount.mockResolvedValue(DEFAULT_QUEUE_MAX_PENDING);

        await expect(
          service.submitFetchJob({ urls: ['https://example.com'] }),
        ).rejects.toThrow(ServiceUnavailableException);
      });

      it('should reject submissions when queue exceeds capacity', async () => {
        mockQueue.getWaitingCount.mockResolvedValue(
          DEFAULT_QUEUE_MAX_PENDING + 1000,
        );

        await expect(
          service.submitFetchJob({ urls: ['https://example.com'] }),
        ).rejects.toThrow(ServiceUnavailableException);
      });

      it('should not create job record when rejecting due to backpressure', async () => {
        mockQueue.getWaitingCount.mockResolvedValue(DEFAULT_QUEUE_MAX_PENDING);

        await expect(
          service.submitFetchJob({ urls: ['https://example.com'] }),
        ).rejects.toThrow();

        // No orphaned job record should be created
        expect(jobStorage.createJob).not.toHaveBeenCalled();
      });

      it('should accept submissions when queue has capacity', async () => {
        mockQueue.getWaitingCount.mockResolvedValue(
          DEFAULT_QUEUE_MAX_PENDING - 1,
        );

        const result = await service.submitFetchJob({
          urls: ['https://example.com'],
        });

        expect(result).toHaveProperty('jobId');
      });
    });
  });

  describe('fetchJobDetails', () => {
    it('should return job details when job exists', async () => {
      const job: FetchJob = {
        jobId: 'test-job',
        status: JobStatus.PENDING,
        urls: ['https://example.com'],
        results: [],
        submittedAt: new Date(),
        totalUrls: 1,
        successCount: 0,
        failedCount: 0,
      };

      jobStorage.getJob.mockResolvedValue(job);

      const result = await service.fetchJobDetails('test-job');

      expect(result).toEqual(job);
    });

    it('should throw NotFoundException when job does not exist', async () => {
      jobStorage.getJob.mockResolvedValue(undefined);

      await expect(service.fetchJobDetails('non-existent')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should include job ID in not found error message', async () => {
      jobStorage.getJob.mockResolvedValue(undefined);

      await expect(service.fetchJobDetails('my-job-id')).rejects.toThrow(
        'Job with ID my-job-id not found',
      );
    });
  });
});
