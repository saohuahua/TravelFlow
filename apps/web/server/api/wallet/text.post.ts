import { SmartWalletTextSchema } from '@travelflow/shared/receipt';
import { input } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { intakeWalletText } from '../../lib/smart-wallet';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, SmartWalletTextSchema);
  const result = intakeWalletText(db, scope, body.text, body.name);
  setResponseStatus(event, 201);
  return result;
});
