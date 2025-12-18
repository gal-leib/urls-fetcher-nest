import { Test, TestingModule } from '@nestjs/testing';
import { UrlFetcherService } from './url-fetcher.service';
import { UrlFetchStatus } from './models/fetch-job.entity';

/**
 * Creates a mock ReadableStream body from a string.
 * Simulates chunked reading behavior for testing the streaming implementation.
 */
function createMockBody(content: string, chunkSize = 1024) {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  let offset = 0;

  return {
    getReader: () => ({
      read: jest.fn().mockImplementation(() => {
        if (offset >= data.length) {
          return Promise.resolve({ done: true, value: undefined });
        }
        const chunk = data.slice(offset, offset + chunkSize);
        offset += chunkSize;
        return Promise.resolve({ done: false, value: chunk });
      }),
      cancel: jest.fn().mockResolvedValue(undefined),
    }),
  };
}

describe('UrlFetcherService', () => {
  let service: UrlFetcherService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UrlFetcherService],
    }).compile();

    service = module.get<UrlFetcherService>(UrlFetcherService);
  });

  describe('fetchUrl', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should successfully fetch a URL', async () => {
      const mockResponse = {
        status: 200,
        headers: new Map([['content-type', 'text/html']]),
        body: createMockBody('Response body'),
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.SUCCESS);
      expect(result.httpStatus).toBe(200);
      expect(result.responseBody).toBe('Response body');
      expect(result.responseHeaders).toEqual({ 'content-type': 'text/html' });
      expect(result.error).toBeUndefined();
      expect(result.duration).toBeGreaterThanOrEqual(0);
    });

    it('should limit response body to 100KB', async () => {
      const largeBody = 'x'.repeat(200000); // 200KB
      const mockResponse = {
        status: 200,
        headers: new Map(),
        body: createMockBody(largeBody),
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.responseBody?.length).toBe(100000);
    });

    it('should handle network errors', async () => {
      global.fetch = jest.fn().mockRejectedValue(new Error('Network error'));

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.FAILED);
      expect(result.error).toBe('Network error');
      expect(result.duration).toBeGreaterThanOrEqual(0);
    });

    it('should handle abort errors', async () => {
      const abortError = new Error('AbortError');
      abortError.name = 'AbortError';

      global.fetch = jest.fn().mockRejectedValue(abortError);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.FAILED);
      expect(result.error).toBe('AbortError');
    });

    it('should handle various HTTP status codes', async () => {
      for (const statusCode of [301, 404, 500]) {
        const mockResponse = {
          status: statusCode,
          headers: new Map(),
          body: createMockBody('Error page'),
        };

        global.fetch = jest.fn().mockResolvedValue(mockResponse);

        const result = await service.fetchUrl('https://example.com');

        expect(result.status).toBe(UrlFetchStatus.SUCCESS);
        expect(result.httpStatus).toBe(statusCode);
      }
    });

    it('should convert headers correctly', async () => {
      const mockResponse = {
        status: 200,
        headers: new Map([
          ['content-type', 'text/html'],
          ['set-cookie', 'cookie1=value1'],
          ['cache-control', 'no-cache'],
        ]),
        body: createMockBody('Body'),
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.responseHeaders).toEqual({
        'content-type': 'text/html',
        'set-cookie': 'cookie1=value1',
        'cache-control': 'no-cache',
      });
    });

    it('should handle response with null body', async () => {
      const mockResponse = {
        status: 204,
        headers: new Map(),
        body: null,
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.SUCCESS);
      expect(result.httpStatus).toBe(204);
      expect(result.responseBody).toBe('');
    });

    it('should handle empty response body', async () => {
      const mockResponse = {
        status: 200,
        headers: new Map(),
        body: createMockBody(''),
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.SUCCESS);
      expect(result.responseBody).toBe('');
    });

    it('should handle streaming error during body read', async () => {
      const mockReader = {
        read: jest
          .fn()
          .mockResolvedValueOnce({
            done: false,
            value: new TextEncoder().encode('partial'),
          })
          .mockRejectedValueOnce(new Error('Stream interrupted')),
        cancel: jest.fn().mockResolvedValue(undefined),
      };

      const mockResponse = {
        status: 200,
        headers: new Map(),
        body: { getReader: () => mockReader },
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.FAILED);
      expect(result.error).toBe('Stream interrupted');
    });

    it('should handle redirected response metadata', async () => {
      const mockResponse = {
        status: 200,
        headers: new Map(),
        body: createMockBody('redirected content'),
        url: 'https://final-destination.com/page',
        redirected: true,
      };

      global.fetch = jest.fn().mockResolvedValue(mockResponse);

      const result = await service.fetchUrl('https://example.com');

      expect(result.status).toBe(UrlFetchStatus.SUCCESS);
      expect(result.finalUrl).toBe('https://final-destination.com/page');
      expect(result.wasRedirected).toBe(true);
    });
  });
});
