/* eslint-disable @typescript-eslint/unbound-method */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { UrlFetchProcessor } from './url-fetch.processor';
import { UrlFetchJobData } from './dto/url-fetch-job-data.dto';
import { JobStorageService } from './job-storage.service';
import { UrlFetcherService } from './url-fetcher.service';
import { UrlFetchStatus, UrlResult } from './models/fetch-job.entity';

describe('UrlFetchProcessor', () => {
  let processor: UrlFetchProcessor;
  let jobStorage: jest.Mocked<JobStorageService>;
  let urlFetcher: jest.Mocked<UrlFetcherService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UrlFetchProcessor,
        {
          provide: JobStorageService,
          useValue: {
            saveResultAndCheckCompletion: jest.fn().mockResolvedValue(false),
            finalizeJob: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: UrlFetcherService,
          useValue: {
            fetchUrl: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(50),
          },
        },
      ],
    }).compile();

    processor = module.get<UrlFetchProcessor>(UrlFetchProcessor);
    jobStorage = module.get(JobStorageService);
    urlFetcher = module.get(UrlFetcherService);
  });

  describe('process', () => {
    it('should fetch URL and save result', async () => {
      const mockResult: UrlResult = {
        url: 'https://example.com',
        status: UrlFetchStatus.SUCCESS,
        httpStatus: 200,
        fetchedAt: new Date(),
        duration: 100,
      };

      urlFetcher.fetchUrl.mockResolvedValue(mockResult);
      jobStorage.saveResultAndCheckCompletion.mockResolvedValue(false);

      const mockJob = {
        data: {
          jobId: 'test-job-123',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
      } as Job<UrlFetchJobData>;

      await processor.process(mockJob);

      expect(urlFetcher.fetchUrl).toHaveBeenCalledWith('https://example.com');
      expect(jobStorage.saveResultAndCheckCompletion).toHaveBeenCalledWith(
        'test-job-123',
        mockResult,
        1,
      );
      expect(jobStorage.finalizeJob).not.toHaveBeenCalled();
    });

    it('should finalize job when all URLs are complete', async () => {
      const mockResult: UrlResult = {
        url: 'https://example.com',
        status: UrlFetchStatus.SUCCESS,
        httpStatus: 200,
        fetchedAt: new Date(),
        duration: 100,
      };

      urlFetcher.fetchUrl.mockResolvedValue(mockResult);
      jobStorage.saveResultAndCheckCompletion.mockResolvedValue(true);

      const mockJob = {
        data: {
          jobId: 'test-job-123',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
      } as Job<UrlFetchJobData>;

      await processor.process(mockJob);

      expect(jobStorage.finalizeJob).toHaveBeenCalledWith('test-job-123');
    });

    it('should propagate fetch errors for retry handling', async () => {
      const error = new Error('Network error');
      urlFetcher.fetchUrl.mockRejectedValue(error);

      const mockJob = {
        data: {
          jobId: 'test-job-123',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
      } as Job<UrlFetchJobData>;

      await expect(processor.process(mockJob)).rejects.toThrow('Network error');
    });
  });

  describe('handleMaxRetriesExceeded', () => {
    // Test the actual behavior directly - no timing hacks needed

    it('should save failed result with error message', async () => {
      const error = new Error('Connection refused');
      const mockJob = {
        data: {
          jobId: 'test-job-123',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
      } as Job<UrlFetchJobData>;

      jobStorage.saveResultAndCheckCompletion.mockResolvedValue(false);

      // Call the method directly
      await processor['handleMaxRetriesExceeded'](mockJob, error);

      expect(jobStorage.saveResultAndCheckCompletion).toHaveBeenCalledWith(
        'test-job-123',
        expect.objectContaining({
          url: 'https://example.com',
          status: UrlFetchStatus.FAILED,
          error: 'Max retries exceeded: Connection refused',
          fetchedAt: expect.any(Date),
        }),
        1,
      );
    });

    it('should finalize job when this was the last URL', async () => {
      const error = new Error('Timeout');
      const mockJob = {
        data: {
          jobId: 'test-job-456',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
      } as Job<UrlFetchJobData>;

      jobStorage.saveResultAndCheckCompletion.mockResolvedValue(true);

      await processor['handleMaxRetriesExceeded'](mockJob, error);

      expect(jobStorage.finalizeJob).toHaveBeenCalledWith('test-job-456');
    });

    it('should not finalize job when other URLs are still pending', async () => {
      const error = new Error('Timeout');
      const mockJob = {
        data: {
          jobId: 'test-job-789',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 3,
        },
      } as Job<UrlFetchJobData>;

      jobStorage.saveResultAndCheckCompletion.mockResolvedValue(false);

      await processor['handleMaxRetriesExceeded'](mockJob, error);

      expect(jobStorage.finalizeJob).not.toHaveBeenCalled();
    });
  });

  describe('onFailed', () => {
    // Test the routing logic using spies

    it('should trigger failure handling when max retries exceeded', () => {
      const error = new Error('Network error');
      const mockJob = {
        data: {
          jobId: 'test-job-123',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
        attemptsMade: 3,
        opts: { attempts: 3 },
      } as Job<UrlFetchJobData>;

      const handleSpy = jest
        .spyOn(processor as never, 'handleMaxRetriesExceeded')
        .mockResolvedValue(undefined);

      processor.onFailed(mockJob, error);

      expect(handleSpy).toHaveBeenCalledWith(mockJob, error);
    });

    it('should not trigger failure handling when retries remain', () => {
      const error = new Error('Network error');
      const mockJob = {
        data: {
          jobId: 'test-job-789',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 1,
        },
        attemptsMade: 1,
        opts: { attempts: 3 },
      } as Job<UrlFetchJobData>;

      const handleSpy = jest
        .spyOn(processor as never, 'handleMaxRetriesExceeded')
        .mockResolvedValue(undefined);

      processor.onFailed(mockJob, error);

      expect(handleSpy).not.toHaveBeenCalled();
    });

    it('should use default of 3 attempts when opts.attempts is undefined', () => {
      const error = new Error('Server error');
      const mockJob = {
        data: {
          jobId: 'test-job-default',
          url: 'https://example.com',
          urlIndex: 0,
          totalUrls: 2,
        },
        attemptsMade: 3,
        opts: {},
      } as Job<UrlFetchJobData>;

      const handleSpy = jest
        .spyOn(processor as never, 'handleMaxRetriesExceeded')
        .mockResolvedValue(undefined);

      processor.onFailed(mockJob, error);

      expect(handleSpy).toHaveBeenCalled();
    });
  });

  describe('onModuleInit', () => {
    it('should apply concurrency setting from configuration to worker', async () => {
      // Create processor with specific concurrency config
      const customConcurrency = 25;
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UrlFetchProcessor,
          {
            provide: JobStorageService,
            useValue: {
              saveResultAndCheckCompletion: jest.fn(),
              finalizeJob: jest.fn(),
            },
          },
          {
            provide: UrlFetcherService,
            useValue: { fetchUrl: jest.fn() },
          },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn().mockReturnValue(customConcurrency),
            },
          },
        ],
      }).compile();

      const testProcessor = module.get<UrlFetchProcessor>(UrlFetchProcessor);

      // Mock the worker property that WorkerHost provides
      const mockWorker = { concurrency: 1 };
      Object.defineProperty(testProcessor, 'worker', {
        value: mockWorker,
        writable: true,
      });

      testProcessor.onModuleInit();

      expect(mockWorker.concurrency).toBe(customConcurrency);
    });

    it('should use default concurrency of 50 when not configured', async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UrlFetchProcessor,
          {
            provide: JobStorageService,
            useValue: {
              saveResultAndCheckCompletion: jest.fn(),
              finalizeJob: jest.fn(),
            },
          },
          {
            provide: UrlFetcherService,
            useValue: { fetchUrl: jest.fn() },
          },
          {
            provide: ConfigService,
            useValue: {
              // Simulate ConfigService returning the default value
              get: jest
                .fn()
                .mockImplementation((key: string, defaultValue: number) => {
                  if (key === 'QUEUE_CONCURRENCY') {
                    return defaultValue; // Return the default (50)
                  }
                  return undefined;
                }),
            },
          },
        ],
      }).compile();

      const testProcessor = module.get<UrlFetchProcessor>(UrlFetchProcessor);

      const mockWorker = { concurrency: 1 };
      Object.defineProperty(testProcessor, 'worker', {
        value: mockWorker,
        writable: true,
      });

      testProcessor.onModuleInit();

      expect(mockWorker.concurrency).toBe(50);
    });
  });
});
