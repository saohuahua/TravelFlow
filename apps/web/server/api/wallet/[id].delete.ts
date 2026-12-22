import { employeeApi, resourceId } from '../../lib/demo-runtime';
import { dismissWalletItem } from '../../lib/smart-wallet';

export default employeeApi((event, db, scope) => {
  const id = resourceId(event);
  return dismissWalletItem(db, scope, id);
});
