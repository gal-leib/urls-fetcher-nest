export const URL_FETCH_QUEUE = 'url-fetch';

export const FETCH_CONFIG = {
  REQUEST_TIMEOUT_MS: 30000,
  MAX_RESPONSE_SIZE_IN_BYTES: 100000, // 100KB
} as const;

export const DEFAULT_QUEUE_MAX_PENDING = 10000;

// Input validation limits
export const VALIDATION_LIMITS = {
  MAX_URL_LENGTH: 2048,
  MAX_URLS_PER_REQUEST: 100,
  MIN_URLS_PER_REQUEST: 1,
} as const;

// Body parser limit derived from validation limits:
// (max URLs * max URL length) + JSON overhead (array syntax, quotes, commas)
const JSON_OVERHEAD_BYTES = 1024; // {"urls":["...",]} + padding
export const DEFAULT_BODY_LIMIT_BYTES =
  VALIDATION_LIMITS.MAX_URLS_PER_REQUEST * VALIDATION_LIMITS.MAX_URL_LENGTH +
  JSON_OVERHEAD_BYTES;
