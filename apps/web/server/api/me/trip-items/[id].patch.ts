import { PersonalItemUpdateSchema } from '@travelflow/shared/tools';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { updatePersonalItem } from '../../../lib/personal-tools';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';

export default employeeApi(async (event, db, scope) => {
  const id = resourceId(event);
  const body = await input(event, PersonalItemUpdateSchema);
  const result = writeOnce(db, scope, 'me.trip-items.update', idempotencyKey(event), { id, ...body }, () => updatePersonalItem(db, scope, id, body));
  return result.value;
});
