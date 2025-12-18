import { Provider } from '@nestjs/common';
import { mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';
import { createClient, type Client } from '@libsql/client';
import { drizzle, LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema';

export const DATABASE_CONNECTION = 'DATABASE_CONNECTION';
export const SQLITE_DATABASE = 'SQLITE_DATABASE';

export type DatabaseConnection = LibSQLDatabase<typeof schema>;

export const sqliteProvider: Provider = {
  provide: SQLITE_DATABASE,
  useFactory: async (): Promise<Client> => {
    const databasePath = process.env.DATABASE_PATH || './data/jobs.sqlite';

    const dir = dirname(databasePath);
    if (dir && !existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    // Convert file path to URL format for libsql
    const url = databasePath.startsWith('file:')
      ? databasePath
      : `file:${databasePath}`;

    const client = createClient({ url });

    // Enable WAL mode for better concurrent access
    await client.execute('PRAGMA journal_mode=WAL');
    // Wait up to 5 seconds for locks to clear instead of failing immediately
    // This prevents SQLITE_BUSY errors under concurrent write load
    await client.execute('PRAGMA busy_timeout=5000');

    return client;
  },
};

export const databaseProvider: Provider = {
  provide: DATABASE_CONNECTION,
  inject: [SQLITE_DATABASE],
  useFactory: (client: Client): DatabaseConnection => {
    return drizzle(client, { schema });
  },
};
