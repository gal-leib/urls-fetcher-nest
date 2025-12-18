/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { UrlsService } from './urls.service';
import { JobStorageService } from './job-storage.service';
import { JobStatus } from './models/fetch-job.entity';
import { URL_FETCH_QUEUE, DEFAULT_QUEUE_MAX_PENDING } from './constants';
import { DatabaseModule } from '../database/database.module';
import { cleanupSqliteFiles } from '../../test/utils/test-database';

describe('UrlsService (integration)', () => {
  let module: TestingModule;
  let service: UrlsService;
  let jobStorage: JobStorageService;
  let mockQueue: { addBulk: jest.Mock; getWaitingCount: jest.Mock };
  const testDbPath = './data/test-urls-service-integration.sqlite';

  beforeAll(async () => {
    process.env.DATABASE_PATH = testDbPath;

    // Clean up any existing test database
    cleanupSqliteFiles(testDbPath);

    mockQueue = {
      addBulk: jest.fn().mockResolvedValue([]),
      getWaitingCount: jest.fn().mockResolvedValue(0),
    };

    module = await Test.createTestingModule({
      imports: [DatabaseModule],
      providers: [
        UrlsService,
        JobStorageService,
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

    // Initialize module to trigger lifecycle hooks (runs migrations)
    await module.init();

    service = module.get<UrlsService>(UrlsService);
    jobStorage = module.get<JobStorageService>(JobStorageService);
  });

  afterAll(async () => {
    await module.close();
    cleanupSqliteFiles(testDbPath);
  });

  beforeEach(() => {
    mockQueue.addBulk.mockClear();
  });

  it('should mark job as FAILED with error when queueing fails', async () => {
    mockQueue.addBulk.mockRejectedValueOnce(
      new Error('Redis connection failed'),
    );

    await expect(
      service.submitFetchJob({ urls: ['https://example.com'] }),
    ).rejects.toThrow('Queue unavailable');

    // Get jobId from what was passed to addBulk before it failed
    const addBulkCalls = mockQueue.addBulk.mock.calls;
    expect(addBulkCalls.length).toBe(1);
    const jobId = addBulkCalls[0][0][0].data.jobId as string;

    const job = await jobStorage.getJob(jobId);
    expect(job).toBeDefined();
    expect(job!.status).toBe(JobStatus.FAILED);
    expect(job!.error).toBe('Failed to queue URLs for processing');
  });

  it('should mark job as PROCESSING after successful queueing', async () => {
    mockQueue.addBulk.mockResolvedValueOnce([]);

    const { jobId } = await service.submitFetchJob({
      urls: ['https://example.com'],
    });

    const job = await jobStorage.getJob(jobId);
    expect(job).toBeDefined();
    expect(job!.status).toBe(JobStatus.PROCESSING);
  });
});
