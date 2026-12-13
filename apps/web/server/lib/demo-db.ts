import { aiCapabilities } from '@travelflow/shared/ai';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations, transaction } from './sqlite';
import { installPolicySeed } from './policy-store';
import { loadShowcasePack } from './demo-showcase';

const demoAccounts = [
  ['lanxu', 'employee-chen', 'chen-yu', '澜序科技', '陈宇', '企业解决方案部', 'P5', 'employee'],
  ['lanxu', 'employee-test', 'test-colleague', '澜序科技', '同租户测试员工', '企业解决方案部', 'P5', 'employee'],
  ['lanxu', 'policy-test', 'test-policy-other-dept', '澜序科技', '其他部门测试员工', '客户服务部', 'P5', 'employee'],
  ['other-tenant', 'employee-chen', 'test-other-tenant', '隔离测试企业', '跨租户测试员工', '测试部', 'P5', 'employee'],
  ['lanxu', 'finance-test', 'test-finance', '澜序科技', '财务测试账号', '财务部', 'P5', 'finance'],
  ['lanxu', 'ai-admin', 'test-ai-admin', '澜序科技', 'AI 工程管理员', '工程部', 'P5', 'employee'],
  ['lanxu', 'ai-trace', 'test-ai-trace', '澜序科技', 'Trace 只读账号', '工程部', 'P5', 'employee'],
] as const;

export const publicDemoAccount = { id: 'chen-yu', name: '陈宇', organization: '澜序科技' };
export const demoFinanceAccount = { id: 'test-finance', name: '财务测试账号', organization: '澜序科技' };

export const demoAiAccounts = demoAccounts.slice(5).map(([, , id, organization, name]) => ({ id, name, organization }));

export async function openDemoDatabase(path: string, testAccounts: boolean, showcase = false) {
  const storage = useStorage<string>('assets:demo-migrations');
  const names = (await storage.getKeys()).filter((name) => /^\d{3}-[\w-]+\.sql$/.test(name)).sort();
  if (!names.length) throw new Error('Missing demo migrations');
  const migrations = await Promise.all(names.map(async (name) => {
    const sql = await storage.getItem(name);
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('Empty demo migration');
    return { name, sql };
  }));
  const filename = resolve(path);
  await mkdir(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename, { enableForeignKeyConstraints: true, timeout: 250 });
  try {
    if (db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode !== 'wal') throw new Error('Demo database requires WAL');
    applyMigrations(db, migrations);
    transaction(db, () => {
      const add = db.prepare(`INSERT INTO demo_people (tenant_id, actor_id, account_id, organization, name, department, level, role)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, actor_id) DO NOTHING`);
      for (const args of testAccounts ? demoAccounts : demoAccounts.slice(0, 1)) add.run(...args);
      if (testAccounts) {
        const engineer = db.prepare('INSERT INTO demo_ai_engineers VALUES (?, ?) ON CONFLICT DO NOTHING');
        const grant = db.prepare('INSERT INTO demo_ai_grants VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
        for (const [actorId, capabilities] of [['ai-admin', aiCapabilities], ['ai-trace', ['trace.read']]] as const) {
          if (engineer.run('lanxu', actorId).changes) {
            for (const capability of capabilities) grant.run('lanxu', actorId, capability);
          }
        }
      }
      db.prepare(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id, id) DO NOTHING`).run('lanxu', 'employee-chen', 'TRIP-001', '华南客户交付',
        '上海', '深圳', '2026-12-01', '2026-12-03', 250000, 300000);
      db.prepare(`INSERT INTO demo_trip_change_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id, trip_id) DO NOTHING`).run('lanxu', 'TRIP-001', '2026-12-02', '2026-12-03', 1,
        120000, 90000, 40000, 35000, 45000, 28000, 2500, 500000);
      db.exec(`INSERT INTO demo_budget_pools (tenant_id, project_id, budget_month, remaining_fen)
        SELECT tenant_id, 'customer-delivery', '2026-12', project_available_fen FROM demo_trip_change_terms
        WHERE tenant_id = 'lanxu' AND trip_id = 'TRIP-001' ON CONFLICT DO NOTHING;
        INSERT INTO demo_trip_budget_refs
        SELECT tenant_id, trip_id, 'customer-delivery', '2026-12' FROM demo_trip_change_terms
        WHERE tenant_id = 'lanxu' AND trip_id = 'TRIP-001' ON CONFLICT DO NOTHING;
        INSERT INTO demo_finance_project_access
        SELECT tenant_id, actor_id, 'customer-delivery' FROM demo_people WHERE account_id = 'test-finance' ON CONFLICT DO NOTHING;`);
      db.prepare('DELETE FROM demo_logins WHERE expires_at <= ?').run(Date.now());
      if (!testAccounts) db.exec(`DELETE FROM demo_logins WHERE (tenant_id, actor_id) IN
        (SELECT tenant_id, actor_id FROM demo_people WHERE account_id <> 'chen-yu')`);
    });
    installPolicySeed(db);
    if (showcase) loadShowcasePack(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
