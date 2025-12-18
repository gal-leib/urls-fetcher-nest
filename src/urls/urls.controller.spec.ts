/* eslint-disable @typescript-eslint/unbound-method */
import { Test, TestingModule } from '@nestjs/testing';
import { UrlsController } from './urls.controller';
import { UrlsService } from './urls.service';
import { FetchJob, JobStatus } from './models/fetch-job.entity';

describe('UrlsController', () => {
  let controller: UrlsController;
  let urlsService: jest.Mocked<UrlsService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UrlsController],
      providers: [
        {
          provide: UrlsService,
          useValue: {
            submitFetchJob: jest.fn().mockResolvedValue({ jobId: '' }),
            fetchJobDetails: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    controller = module.get<UrlsController>(UrlsController);
    urlsService = module.get(UrlsService);
  });

  describe('fetchUrls', () => {
    it('should submit a fetch job and return jobId', async () => {
      const expectedJobId = 'test-job-id';
      urlsService.submitFetchJob.mockResolvedValue({ jobId: expectedJobId });

      const result = await controller.fetchUrls({
        urls: ['https://example.com'],
      });

      expect(result).toEqual({ jobId: expectedJobId });
      expect(urlsService.submitFetchJob).toHaveBeenCalledWith({
        urls: ['https://example.com'],
      });
    });
  });

  describe('getUrlsByJobId', () => {
    it('should return job details', async () => {
      const mockJob: FetchJob = {
        jobId: 'test-job',
        status: JobStatus.COMPLETED,
        urls: ['https://example.com'],
        results: [],
        submittedAt: new Date(),
        totalUrls: 1,
        successCount: 1,
        failedCount: 0,
      };

      urlsService.fetchJobDetails.mockResolvedValue(mockJob);

      const result = await controller.getUrlsByJobId('test-job');

      expect(result).toEqual(mockJob);
      expect(urlsService.fetchJobDetails).toHaveBeenCalledWith('test-job');
    });
  });
});
