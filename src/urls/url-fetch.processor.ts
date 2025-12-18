import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { URL_FETCH_QUEUE } from './constants';
import { JobStorageService } from './job-storage.service';
import { UrlFetcherService } from './url-fetcher.service';
import { UrlFetchStatus } from './models/fetch-job.entity';
import { UrlFetchJobData } from './dto/url-fetch-job-data.dto';

@Processor(URL_FETCH_QUEUE)
export class UrlFetchProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(UrlFetchProcessor.name);
  private readonly concurrency: number;

  constructor(
    private readonly jobStorage: JobStorageService,
    private readonly urlFetcher: UrlFetcherService,
    private readonly configService: ConfigService,
  ) {
    super();
    this.concurrency = this.configService.get<number>('QUEUE_CONCURRENCY', 50);
  }

  onModuleInit(): void {
    this.worker.concurrency = this.concurrency;
    this.logger.log(`Worker concurrency set to ${this.concurrency}`);
  }

  async process(job: Job<UrlFetchJobData>): Promise<void> {
    const { jobId, url, urlIndex, totalUrls } = job.data;
    this.logger.debug(`Processing URL ${urlIndex} for job ${jobId}: ${url}`);

    const result = await this.urlFetcher.fetchUrl(url);

    const isComplete = await this.jobStorage.saveResultAndCheckCompletion(
      jobId,
      result,
      totalUrls,
    );

    if (isComplete) {
      this.logger.log(`Job ${jobId} completed - all URLs processed`);
      await this.jobStorage.finalizeJob(jobId);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<UrlFetchJobData>, error: Error): void {
    this.logger.error(
      `URL fetch failed for job ${job.data.jobId}, URL: ${job.data.url}, attempts: ${job.attemptsMade}, error: ${error.message}`,
    );

    // If all retries exhausted, save a failed result
    if (job.attemptsMade >= (job.opts.attempts ?? 3)) {
      void this.handleMaxRetriesExceeded(job, error);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<UrlFetchJobData>): void {
    this.logger.debug(
      `URL fetch completed for job ${job.data.jobId}: ${job.data.url}`,
    );
  }

  private async handleMaxRetriesExceeded(
    job: Job<UrlFetchJobData>,
    error: Error,
  ): Promise<void> {
    const { jobId, url, totalUrls } = job.data;

    // Save failed result so job can complete
    const failedResult = {
      url,
      status: UrlFetchStatus.FAILED,
      error: `Max retries exceeded: ${error.message}`,
      fetchedAt: new Date(),
    };

    const isComplete = await this.jobStorage.saveResultAndCheckCompletion(
      jobId,
      failedResult,
      totalUrls,
    );

    if (isComplete) {
      this.logger.log(
        `Job ${jobId} completed (with failures) - all URLs processed`,
      );
      await this.jobStorage.finalizeJob(jobId);
    }
  }
}
