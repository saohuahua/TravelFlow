import { getQuery } from 'h3';
import type { SmartWalletItem } from '@travelflow/shared/receipt';
import { employeeApi } from '../../lib/demo-runtime';
import { listSmartWalletItems } from '../../lib/smart-wallet';

const valid = new Set(['unassigned', 'assigned', 'dismissed', 'failed']);

export default employeeApi((event, db, scope) => {
  const raw = getQuery(event).status;
  const status = typeof raw === 'string' && valid.has(raw) ? raw as SmartWalletItem['status'] : undefined;
  return { items: listSmartWalletItems(db, scope, status) };
});
