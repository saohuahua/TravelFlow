import { aiApi } from '../../lib/ai-access';

export default aiApi(null, (_event, _db, scope, capabilities) => ({ name: scope.name, capabilities }));
