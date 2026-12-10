import type { DatabaseSync } from 'node:sqlite';
import type { AiCapability } from '@travelflow/shared/ai';
import type { H3Event } from 'h3';
import type { EngineerIdentity } from './demo-identity';
import { fail } from './demo-http';
import { signedInApi } from './demo-runtime';

export function aiApi<T>(capability: AiCapability | null,
  handler: (event: H3Event, db: DatabaseSync, scope: EngineerIdentity, grants: AiCapability[]) => T) {
  return signedInApi((event, db, scope) => {
    if (scope.role !== 'engineer') fail(403, 'AI_ENGINEER_REQUIRED', '当前身份无法访问 AI 控制台');
    const grants = db.prepare('SELECT capability FROM demo_ai_grants WHERE tenant_id = ? AND actor_id = ? ORDER BY capability')
      .all(scope.tenantId, scope.actorId).map(({ capability }) => capability as AiCapability);
    if (capability && !grants.includes(capability)) fail(403, 'AI_CAPABILITY_REQUIRED', '当前账号缺少此操作权限');
    return handler(event, db, scope, grants);
  });
}
