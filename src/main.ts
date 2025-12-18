import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { json } from 'express';
import { AppModule } from './app.module';
import { DEFAULT_BODY_LIMIT_BYTES } from './urls/constants';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);

  // Enable graceful shutdown for BullMQ workers
  app.enableShutdownHooks();

  // Body size limit - first line of defense against oversized payloads
  // Derived from VALIDATION_LIMITS in constants.ts (not independently configurable)
  app.use(json({ limit: DEFAULT_BODY_LIMIT_BYTES }));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  logger.log(`Application running on port ${port}`);
}
void bootstrap();
