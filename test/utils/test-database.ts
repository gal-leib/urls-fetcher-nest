import { createClient, type Client } from '@libsql/client';
import { drizzle, LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { sql } from 'drizzle-orm';
import { existsSync, unlinkSync } from 'fs';
import * as path from 'path';
import * as schema from '../../src/database/schema';

export interface TestDatabase {
  db: LibSQLDatabase<typeof schema>;
  client: Client;
  path: string;
}

/**
 * Creates an isolated SQLite database for testing.
 * Each call creates a unique database file to ensure test isolation.
 */
export async function createTestDatabase(
  prefix = 'test',
): Promise<TestDatabase> {
  const dbPath = path.join(
    '/tmp',
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`,
  );
  const client = createClient({ url: `file:${dbPath}` });
  const db = drizzle(client, { schema });

  // Run migrations to create tables
  await migrate(db, { migrationsFolder: './drizzle' });

  // Enable WAL mode for better concurrent access
  await db.run(sql`PRAGMA journal_mode=WAL`);
  // Set busy timeout to wait for locks instead of failing immediately
  await db.run(sql`PRAGMA busy_timeout=5000`);

  return { db, client, path: dbPath };
}

/**
 * Cleans up SQLite database files (main + WAL + SHM).
 * Safe to call even if files don't exist.
 */
export function cleanupTestDatabase(testDb: TestDatabase): void {
  testDb.client.close();
  cleanupSqliteFiles(testDb.path);
}

/**
 * Removes SQLite database files by path.
 * Handles the main database file plus WAL and SHM files.
 */
export function cleanupSqliteFiles(dbPath: string): void {
  const files = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`];
  for (const file of files) {
    try {
      if (existsSync(file)) {
        unlinkSync(file);
      }
    } catch {
      // Ignore cleanup errors - files may already be deleted
    }
  }
}
