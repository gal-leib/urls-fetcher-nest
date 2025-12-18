import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { UrlsService } from './urls.service';
import { UrlFetchJobSubmitDto } from './dto/url-fetch-job-submit.dto';
import { JobSubmitResponseDto } from './dto/job-submit-response.dto';
import { FetchJob } from './models/fetch-job.entity';

@Controller('urls')
export class UrlsController {
  constructor(private readonly urlsService: UrlsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async fetchUrls(
    @Body() urlFetchJobSubmitDto: UrlFetchJobSubmitDto,
  ): Promise<JobSubmitResponseDto> {
    return await this.urlsService.submitFetchJob(urlFetchJobSubmitDto);
  }

  @Get(':jobId')
  async getUrlsByJobId(@Param('jobId') jobId: string): Promise<FetchJob> {
    return await this.urlsService.fetchJobDetails(jobId);
  }
}
