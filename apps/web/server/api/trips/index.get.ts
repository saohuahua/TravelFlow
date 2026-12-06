import { listTrips } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi((_event, db, scope) => listTrips(db, scope));
