import { readSessionDetail } from '../../lib/demo-repository';
import { employeeApi, resourceId } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => readSessionDetail(db, scope, resourceId(event)));
