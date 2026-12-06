import { employeeApi } from '../../lib/demo-runtime';
import { listPolicyVersions, policyScope } from '../../lib/policy-store';

export default employeeApi((_event, db, identity) => listPolicyVersions(db, policyScope(identity)));
