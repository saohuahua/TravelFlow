import { employeeApi } from '../../lib/demo-runtime';
import { receiptOptions, receiptUpload } from '../../lib/receipt-files';
import { intakeWalletFiles } from '../../lib/smart-wallet';

export default employeeApi(async (event, db, scope) => {
  const files = await receiptUpload(event);
  const items = await intakeWalletFiles(db, scope, receiptOptions(event), files);
  setResponseStatus(event, 201);
  return { items };
});
