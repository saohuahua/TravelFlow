import { PersonalItemCreateSchema } from '@travelflow/shared/tools';
import { employeeApi } from '../../../lib/demo-runtime';
import { createPersonalItem } from '../../../lib/personal-tools';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, PersonalItemCreateSchema);
  const result = writeOnce(db, scope, 'me.trip-items.create', idempotencyKey(event), body, () => createPersonalItem(db, scope, body));
  setResponseStatus(event, result.created && result.value.created ? 201 : 200);
  return result.value.item;
});
