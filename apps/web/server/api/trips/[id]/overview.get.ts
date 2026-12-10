import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readTripOverview } from '../../../lib/trip-store';

export default employeeApi((event, db, identity) => readTripOverview(db, identity, resourceId(event)));
