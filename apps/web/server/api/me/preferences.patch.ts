import { PreferenceSchema } from '@travelflow/shared/protocol';
import { idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) => {
  const values = await input(event, PreferenceSchema);
  return writeOnce(db, scope, 'me.preferences', idempotencyKey(event), values, () => {
    db.prepare('UPDATE demo_people SET compact = ? WHERE tenant_id = ? AND actor_id = ?')
      .run(Number(values.compact), scope.tenantId, scope.actorId);
    return values;
  }).value;
});
