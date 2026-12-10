import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readRunTrajectory } from '../../../lib/trip-store';

export default employeeApi((event, db, identity) => readRunTrajectory(db, identity, resourceId(event)));
