import { employeeApi } from '../../../lib/demo-runtime';
import { listShortcuts } from '../../../lib/personal-tools';

export default employeeApi((_event, db, scope) => listShortcuts(db, scope));
