import { signedInApi } from '../../lib/demo-runtime';
import { listApprovalInbox } from '../../lib/approval-chain';

export default signedInApi((_event, db, actor) => {
  return listApprovalInbox(db, actor);
});
