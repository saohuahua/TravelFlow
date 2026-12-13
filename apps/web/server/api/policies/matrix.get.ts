import { employeeApi } from '../../lib/demo-runtime';
import { resolvePolicyMatrix } from '../../lib/policy-store';

export default employeeApi((_event, db, identity) => resolvePolicyMatrix(db, identity));
