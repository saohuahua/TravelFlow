import { employeeApi, resourceId } from '../../lib/demo-runtime';
import { policyScope, readPolicyDocument } from '../../lib/policy-store';

export default employeeApi((event, db, identity) => readPolicyDocument(db, policyScope(identity), resourceId(event)));
