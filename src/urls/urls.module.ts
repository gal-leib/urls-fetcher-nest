import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { UrlsController } from './urls.controller';
import { UrlsService } from './urls.service';
import { JobStorageService } from './job-storage.service';
import { UrlFetcherService } from './url-fetcher.service';
import { UrlFetchProcessor } from './url-fetch.processor';
import { URL_FETCH_QUEUE } from './constants';

@Module({
  imports: [
    BullModule.registerQueue({
      name: URL_FETCH_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    }),
  ],
  controllers: [UrlsController],
  providers: [
    UrlsService,
    JobStorageService,
    UrlFetcherService,
    UrlFetchProcessor,
  ],
  exports: [UrlsService, BullModule],
})
export class UrlsModule {}
