import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsUrl,
  MaxLength,
} from 'class-validator';
import { VALIDATION_LIMITS } from '../constants';

export class UrlFetchJobSubmitDto {
  @IsArray({ message: 'urls must be an array' })
  @ArrayMinSize(VALIDATION_LIMITS.MIN_URLS_PER_REQUEST, {
    message: 'At least one URL is required',
  })
  @ArrayMaxSize(VALIDATION_LIMITS.MAX_URLS_PER_REQUEST, {
    message: `Maximum ${VALIDATION_LIMITS.MAX_URLS_PER_REQUEST} URLs allowed per request`,
  })
  @MaxLength(VALIDATION_LIMITS.MAX_URL_LENGTH, {
    each: true,
    message: `Each URL must be at most ${VALIDATION_LIMITS.MAX_URL_LENGTH} characters`,
  })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { each: true, message: 'Each URL must be a valid HTTP or HTTPS URL' },
  )
  urls: string[];
}
