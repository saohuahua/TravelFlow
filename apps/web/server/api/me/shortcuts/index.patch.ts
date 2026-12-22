import { ShortcutPatchSchema } from '@travelflow/shared/tools';
import { employeeApi } from '../../../lib/demo-runtime';
import { patchShortcut } from '../../../lib/personal-tools';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, ShortcutPatchSchema);
  const result = writeOnce(db, scope, 'me.shortcuts.patch', idempotencyKey(event), body, () => patchShortcut(db, scope, body));
  return result.value;
});
