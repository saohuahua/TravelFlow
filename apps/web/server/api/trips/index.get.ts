import { listTripsSummary } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi((_event, db, scope) => listTripsSummary(db, scope));
