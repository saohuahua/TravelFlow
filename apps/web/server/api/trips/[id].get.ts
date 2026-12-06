import { tripDetail } from '../../lib/demo-repository';
import { employeeApi, resourceId } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => tripDetail(db, scope, resourceId(event)));
