import {
  Global,
  Module,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
  Logger,
} from '@nestjs/common';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Client } from '@libsql/client';
import {
  DATABASE_CONNECTION,
  SQLITE_DATABASE,
  databaseProvider,
  sqliteProvider,
} from './database.provider';
import type { DatabaseConnection } from './database.provider';

@Global()
@Module({
  providers: [sqliteProvider, databaseProvider],
  exports: [DATABASE_CONNECTION, SQLITE_DATABASE],
})
export class DatabaseModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseModule.name);

  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DatabaseConnection,
    @Inject(SQLITE_DATABASE)
    private readonly client: Client,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.runMigrations();
  }

  onModuleDestroy(): void {
    this.client?.close();
  }

  private async runMigrations(): Promise<void> {
    this.logger.log('Running database migrations...');
    await migrate(this.db, { migrationsFolder: './drizzle' });
    this.logger.log('Database migrations completed');
  }
}
