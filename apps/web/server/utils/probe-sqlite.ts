import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const migrationFiles = ['001-commands.sql', '002-policies.sql'];

function migrate(db: DatabaseSync, migrations: string[]) {
  db.exec('CREATE TABLE IF NOT EXISTS probe_migrations (version INTEGER PRIMARY KEY)');
  const applied = db.prepare('SELECT version FROM probe_migrations WHERE version = ?');
  const record = db.prepare('INSERT INTO probe_migrations (version) VALUES (?)');
  for (const [index, sql] of migrations.entries()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = index + 1;
      if (!applied.get(version)) {
        db.exec(sql);
        record.run(version);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export async function withProbeDatabase<T>(run: (db: DatabaseSync, path: string, wal: unknown) => T): Promise<T> {
  const storage = useStorage<string>('assets:probe-migrations');
  const migrations = await Promise.all(migrationFiles.map(async (file) => {
    const sql = await storage.getItem(file);
    assert.ok(typeof sql === 'string' && sql.length > 0, `Missing migration ${file}`);
    return sql;
  }));
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-sqlite-'));
  const path = join(directory, 'probe.sqlite');
  try {
    using db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    const wal = db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode;
    migrate(db, migrations);
    migrate(db, migrations);
    return run(db, path, wal);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function recordProbeCommand(db: DatabaseSync, key: string, amountFen: number) {
  return db.prepare(`INSERT INTO probe_commands (request_key, trip_id, amount_fen) VALUES (?, 1, ?)
    ON CONFLICT(request_key) DO NOTHING`).run(key, amountFen).changes;
}

export function readProbeCommands(db: DatabaseSync) {
  return db.prepare('SELECT COUNT(*) AS writes, COALESCE(SUM(amount_fen), 0) AS amountFen FROM probe_commands').get();
}

function cosine(left: number[], right: number[]) {
  const dot = left.reduce((sum, value, index) => sum + value * right[index]!, 0);
  return dot / (Math.hypot(...left) * Math.hypot(...right));
}

export function probeSqlite() {
  return withProbeDatabase((db, path, wal) => {
    const report = { mode: 'mock', sqlite: process.versions.sqlite, wal };
    const foreignKeys = db.prepare('PRAGMA foreign_keys').get()?.foreign_keys === 1;
    assert.throws(() => db.prepare('INSERT INTO probe_commands VALUES (?, ?, ?)').run('invalid', 99, 1), /FOREIGN KEY/);
    let writerBusy = false;
    let uncommittedVisible;
    {
      using reader = new DatabaseSync(path, { timeout: 0 });
      db.exec('BEGIN IMMEDIATE');
      recordProbeCommand(db, 'rollback', 1);
      uncommittedVisible = readProbeCommands(reader)?.writes;
      try {
        reader.exec('BEGIN IMMEDIATE');
        reader.exec('ROLLBACK');
      } catch (error) {
        assert.match(String(error), /database is locked/i);
        writerBusy = true;
      } finally {
        db.exec('ROLLBACK');
      }
      assert.equal(recordProbeCommand(reader, 'commit', 380000), 1);
    }
    const rolledBack = db.prepare('SELECT 1 FROM probe_commands WHERE request_key = ?').get('rollback') === undefined;
    assert.equal(recordProbeCommand(db, 'commit', 1), 0);
    const migrations = db.prepare('SELECT COUNT(*) AS count FROM probe_migrations').get()?.count;
    const candidates = [
      { anchor: 'rail-v3', vector: [0, 1] },
      { anchor: 'hotel-v3', vector: [0.9, 0.1] },
    ];
    const vectorTop = candidates.toSorted((a, b) => cosine([1, 0], b.vector) - cosine([1, 0], a.vector))[0]?.anchor;
    db.close();
    using reopened = new DatabaseSync(path);
    const fts = reopened.prepare('SELECT anchor FROM probe_policies WHERE probe_policies MATCH ? AND version = ?')
      .all('"餐补" AND "打车"', 'v3').map(({ anchor }) => anchor);
    return { ...report, foreignKeys, migrations, uncommittedVisible, writerBusy, rolledBack, ...readProbeCommands(reopened), fts, vectorTop };
  });
}
