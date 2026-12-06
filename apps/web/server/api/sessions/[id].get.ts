import { readSession } from '../../lib/demo-repository';
import { employeeApi, resourceId } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => readSession(db, scope, resourceId(event)));
