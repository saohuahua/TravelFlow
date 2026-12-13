import { createHash, randomUUID } from 'node:crypto';

// D6: only a temporary test database and a fake recipient. No migration or worker.
export function fakeOutbox(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS deliveries(
    key TEXT PRIMARY KEY, tenant TEXT, event_id TEXT, channel TEXT, recipient TEXT,
    entity_version INTEGER, template TEXT, status TEXT DEFAULT 'pending', lease TEXT,
    lease_until INTEGER, attempt INTEGER DEFAULT 0, next_at INTEGER DEFAULT 0, receipt TEXT, error_code TEXT,
    UNIQUE(tenant,event_id,channel,recipient))`);
  return {
    enqueue({tenant,eventId,channel,recipient,version,template}) {
      const identity = [tenant,eventId,channel,recipient];
      const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
      db.prepare(`INSERT INTO deliveries(key,tenant,event_id,channel,recipient,entity_version,template)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(key,...identity,version,template);
    },
    take(now, supportsDedup = true) {
      if (!supportsDedup) db.prepare("UPDATE deliveries SET status='review' WHERE status='leased' AND lease_until<=?").run(now);
      db.prepare("UPDATE deliveries SET status='review' WHERE status='leased' AND attempt>=3 AND lease_until<=?").run(now);
      return db.prepare(`UPDATE deliveries SET status='leased',lease=?,lease_until=?,attempt=attempt+1
        WHERE key=(SELECT key FROM deliveries WHERE (status='pending' AND next_at<=?)
          OR (status='leased' AND lease_until<=?) ORDER BY next_at,rowid LIMIT 1)
        RETURNING key,lease,attempt,recipient,template,entity_version`).get(randomUUID(),now+30,now,now);
    },
    finish(job,now,outcome) {
      const retryable = ['limited','temporary'].includes(outcome);
      const status = outcome === 'delivered' ? 'delivered' : outcome === 'revoked' ? 'stopped'
        : retryable && job.attempt < 3 ? 'pending' : 'review';
      const code = status === 'delivered' ? null : retryable ? outcome : status === 'stopped' ? 'revoked' : 'unknown';
      return db.prepare(`UPDATE deliveries SET status=?,lease=NULL,next_at=?,error_code=?,receipt=?
        WHERE key=? AND lease=? AND status='leased' AND lease_until>?`)
        .run(status,now+2**job.attempt,code,status === 'delivered' ? 'fake-'+job.key : null,job.key,job.lease,now).changes === 1;
    },
    status(key) { return db.prepare('SELECT status FROM deliveries WHERE key=?').get(key).status; },
  };
}
