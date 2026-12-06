import type { DatabaseSync } from 'node:sqlite';

export function transaction<T>(db: DatabaseSync, run: () => T) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = run();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function applyMigrations(db: DatabaseSync, migrations: readonly { name: string; sql: string }[]) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)');
  const get = db.prepare('SELECT name FROM schema_migrations WHERE version = ?');
  const insert = db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)');
  for (const [index, { name, sql }] of migrations.entries()) {
    transaction(db, () => {
      const version = index + 1;
      const applied = get.get(version);
      if (applied?.name === name) return;
      if (applied) throw new Error(`SQLite migration ${version} differs from its recorded name`);
      db.exec(sql);
      insert.run(version, name);
    });
  }
}
