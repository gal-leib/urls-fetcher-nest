import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { UrlFetchJobSubmitDto } from './dto/url-fetch-job-submit.dto';
import { randomUUID } from 'crypto';
import { FetchJob, JobStatus } from './models/fetch-job.entity';
import { JobStorageService } from './job-storage.service';
import { URL_FETCH_QUEUE, DEFAULT_QUEUE_MAX_PENDING } from './constants';
import { UrlFetchJobData } from './dto/url-fetch-job-data.dto';

@Injectable()
export class UrlsService {
  private readonly logger = new Logger(UrlsService.name);
  private readonly maxPending: number;

  constructor(
    private readonly jobStorage: JobStorageService,
    @InjectQueue(URL_FETCH_QUEUE)
    private readonly fetchQueue: Queue<UrlFetchJobData>,
    private readonly configService: ConfigService,
  ) {
    this.maxPending = this.configService.get<number>(
      'QUEUE_MAX_PENDING',
      DEFAULT_QUEUE_MAX_PENDING,
    );
  }

  async submitFetchJob(urlFetchJobSubmitDto: UrlFetchJobSubmitDto): Promise<{
    jobId: string;
  }> {
    const waitingCount = await this.fetchQueue.getWaitingCount();
    if (waitingCount >= this.maxPending) {
      this.logger.warn(
        `Queue capacity exceeded: ${waitingCount} pending (max: ${this.maxPending})`,
      );
      throw new ServiceUnavailableException(
        `Queue capacity exceeded (${waitingCount} pending jobs). Retry later.`,
      );
    }

    const jobId = randomUUID();

    await this.jobStorage.createJob(jobId, urlFetchJobSubmitDto.urls);

    const totalUrls = urlFetchJobSubmitDto.urls.length;
    const jobs = urlFetchJobSubmitDto.urls.map((url, index) => ({
      name: 'fetch-url',
      data: { jobId, url, urlIndex: index, totalUrls },
    }));

    try {
      await this.fetchQueue.addBulk(jobs);
    } catch (error) {
      // Compensation: mark job as FAILED, don't leave garbage PENDING
      this.logger.error(`Failed to queue URLs for job ${jobId}: ${error}`);
      await this.jobStorage.updateJobStatus(jobId, JobStatus.FAILED, {
        error: 'Failed to queue URLs for processing',
      });
      throw new ServiceUnavailableException('Queue unavailable');
    }

    // Best effort status update - if this fails, finalizeJob will still work
    try {
      await this.jobStorage.updateJobStatus(jobId, JobStatus.PROCESSING, {
        startedAt: new Date(),
      });
    } catch (error) {
      this.logger.warn(`Failed to update job ${jobId} to PROCESSING: ${error}`);
      // Don't throw - job will still process correctly
    }

    return { jobId };
  }

  async fetchJobDetails(jobId: string): Promise<FetchJob> {
    const job = await this.jobStorage.getJob(jobId);

    if (!job) {
      throw new NotFoundException(`Job with ID ${jobId} not found`);
    }

    return job;
  }
}
