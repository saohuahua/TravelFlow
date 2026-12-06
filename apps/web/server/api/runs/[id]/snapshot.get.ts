import { readRun } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';

export default employeeApi((event, db, scope) => readRun(db, scope, resourceId(event)).snapshot);
