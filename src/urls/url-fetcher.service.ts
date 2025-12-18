import { Injectable } from '@nestjs/common';
import { UrlResult, UrlFetchStatus } from './models/fetch-job.entity';
import { FETCH_CONFIG } from './constants';

@Injectable()
export class UrlFetcherService {
  async fetchUrl(url: string): Promise<UrlResult> {
    const startTime = Date.now();
    const result: UrlResult = {
      url,
      status: UrlFetchStatus.FAILED,
      fetchedAt: new Date(),
    };

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_CONFIG.REQUEST_TIMEOUT_MS),
        redirect: 'follow',
      });

      // Capture response metadata (duration set after body read)
      result.httpStatus = response.status;
      result.finalUrl = response.url;
      result.wasRedirected = response.redirected;

      // Convert headers to plain object
      result.responseHeaders = {};
      response.headers.forEach((value, key) => {
        result.responseHeaders![key] = value;
      });

      // Read response body with streaming to limit memory usage.
      // We stream instead of using response.text() because the latter downloads
      // the entire response into memory before we can truncate. For large responses
      // (e.g., 500MB files), this would cause memory exhaustion and wasted bandwidth.
      // Streaming allows us to stop reading after reaching MAX_RESPONSE_SIZE_IN_BYTES.
      result.responseBody = await this.readBodyWithLimit(
        response,
        FETCH_CONFIG.MAX_RESPONSE_SIZE_IN_BYTES,
      );

      // Duration includes full request: connection, headers, and body read
      result.duration = Date.now() - startTime;
      result.status = UrlFetchStatus.SUCCESS;
    } catch (error) {
      result.duration = Date.now() - startTime;
      result.error =
        error instanceof Error ? error.message : 'Unknown error occurred';
      result.status = UrlFetchStatus.FAILED;
    }

    return result;
  }

  /**
   * Reads response body up to maxSize bytes using streaming.
   * Cancels the download once the limit is reached to save bandwidth and memory.
   */
  private async readBodyWithLimit(
    response: Response,
    maxSize: number,
  ): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) {
      return '';
    }

    const chunks: Uint8Array[] = [];
    let totalSize = 0;

    try {
      while (totalSize < maxSize) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        totalSize += value.length;
      }
    } finally {
      // Cancel the stream to stop downloading remaining data
      await reader.cancel();
    }

    const combined = Buffer.concat(chunks);
    // Slice to exact limit in case the last chunk pushed us over
    return combined.subarray(0, maxSize).toString('utf-8');
  }
}
