import { SessionDisplaySchema } from '@travelflow/shared/protocol';
import { input } from '../../../lib/demo-http';
import { updateSessionDisplay } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) =>
  updateSessionDisplay(db, scope, resourceId(event), await input(event, SessionDisplaySchema)));
