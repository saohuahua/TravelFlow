import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import { deleteCookie, getCookie, getRequestURL, setCookie, type H3Event } from 'h3';
import { fail } from './demo-http';

const loginCookie = 'travelflow_session';
const sessionSeconds = 8 * 60 * 60;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export type Scope = Pick<Identity, 'tenantId' | 'actorId'>;
export type FinanceIdentity = Omit<Identity, 'role'> & { role: 'finance' };
export type BusinessIdentity = Identity | FinanceIdentity;
export type EngineerIdentity = Omit<Identity, 'role'> & { role: 'engineer' };
export type SignedInIdentity = BusinessIdentity | EngineerIdentity;

function secureCookie(event: H3Event) {
  const configured = useRuntimeConfig(event).demoOrigin;
  return configured ? new URL(configured).protocol === 'https:' : getRequestURL(event).protocol === 'https:';
}

export function demoLogin(event: H3Event, db: DatabaseSync, accountId: string) {
  if (accountId !== 'chen-yu' && !useRuntimeConfig(event).demoTestAccounts) fail(404, 'ACCOUNT_NOT_FOUND', '演示身份不可用');
  const person = db.prepare('SELECT tenant_id, actor_id FROM demo_people WHERE account_id = ?').get(accountId);
  if (!person) fail(404, 'ACCOUNT_NOT_FOUND', '演示身份不可用');
  const token = randomBytes(32).toString('hex');
  const prior = getCookie(event, loginCookie);
  db.prepare('DELETE FROM demo_logins WHERE expires_at <= ? OR token_hash = ?').run(Date.now(), prior ? tokenHash(prior) : '');
  db.prepare('INSERT INTO demo_logins VALUES (?, ?, ?, ?)')
    .run(tokenHash(token), person.tenant_id!, person.actor_id!, Date.now() + sessionSeconds * 1_000);
  setCookie(event, loginCookie, token, { httpOnly: true, secure: secureCookie(event), sameSite: 'lax', path: '/', maxAge: sessionSeconds });
}

export function demoLogout(event: H3Event, db: DatabaseSync) {
  const token = getCookie(event, loginCookie);
  if (token) db.prepare('DELETE FROM demo_logins WHERE token_hash = ?').run(tokenHash(token));
  deleteCookie(event, loginCookie, { path: '/', secure: secureCookie(event) });
}

export function currentIdentity(event: H3Event, db: DatabaseSync): SignedInIdentity {
  const token = getCookie(event, loginCookie);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) fail(401, 'SIGN_IN_REQUIRED', '请先登录');
  const row = db.prepare(`SELECT p.tenant_id AS tenantId, p.actor_id AS actorId, p.organization, p.name, p.department,
    p.level, CASE WHEN ai.actor_id IS NULL THEN p.role ELSE 'engineer' END AS role, p.compact
    FROM demo_logins l JOIN demo_people p USING (tenant_id, actor_id)
    LEFT JOIN demo_ai_engineers ai ON ai.tenant_id = p.tenant_id AND ai.actor_id = p.actor_id
    WHERE l.token_hash = ? AND l.expires_at > ?`).get(tokenHash(token), Date.now());
  if (!row) fail(401, 'SIGN_IN_REQUIRED', '登录已过期');
  const identity = row as unknown as Omit<SignedInIdentity, 'compact' | 'dataSource'> & { compact: number };
  return { ...identity, compact: identity.compact === 1, dataSource: 'demo' };
}

export function currentEmployee(event: H3Event, db: DatabaseSync): Identity {
  const identity = currentIdentity(event, db);
  if (identity.role !== 'employee') fail(403, 'EMPLOYEE_REQUIRED', '当前身份无法访问员工工作台');
  return identity;
}
