import { signedInApi } from '../../lib/demo-runtime';
import { getShowcaseStatus } from '../../lib/demo-showcase';

export default signedInApi((_event, db, scope) => getShowcaseStatus(db, scope.tenantId));
