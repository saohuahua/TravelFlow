import { getRouterParam, send, setResponseHeader } from 'h3';
import { employeeApi, resourceId } from '../../../../lib/demo-runtime';
import { downloadReceipt, receiptOptions } from '../../../../lib/receipt-files';

export default employeeApi(async (event, db, owner) => {
  const id = getRouterParam(event, 'attachmentId') ?? '';
  const { attachment, bytes } = await downloadReceipt(db, owner, resourceId(event), id, receiptOptions(event));
  const name = encodeURIComponent(attachment.name.toWellFormed()).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  setResponseHeader(event, 'Content-Disposition', `attachment; filename*=UTF-8''${name}`);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  setResponseHeader(event, 'Content-Security-Policy', 'sandbox');
  return send(event, bytes, attachment.mime);
});
