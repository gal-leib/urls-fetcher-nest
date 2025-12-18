export enum JobStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export enum UrlFetchStatus {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
}

export class UrlResult {
  url: string;
  status: UrlFetchStatus;
  httpStatus?: number;
  responseBody?: string;
  responseHeaders?: Record<string, string | string[]>;
  duration?: number;
  error?: string;
  fetchedAt?: Date;
  finalUrl?: string;
  wasRedirected?: boolean;
}

export class FetchJob {
  jobId: string;
  status: JobStatus;
  urls: string[];
  results: UrlResult[];
  submittedAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  totalUrls: number;
  successCount: number;
  failedCount: number;
  totalDuration?: number;
  error?: string;
}
