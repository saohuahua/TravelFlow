import type {
  PaymentMethod,
  ReceiptAttachment,
  ReceiptCorrection,
  ReceiptEvent,
  ReceiptFact,
  ReceiptLedger,
  SettlementSplit,
} from '@travelflow/shared/receipt';
import { policyHash } from '../policy/rules.ts';
import { findRedOffsetReplacedIds, isAggregatedTaxiReceipt } from './native-invoice.ts';

type Category = ReceiptEvent['category'];
type Evidence = { id: string; attempt: number; fact?: ReceiptFact; manual: boolean; requiresReview: boolean; target?: string | null };
type Group = { anchor: Evidence; category: Category; evidence: Evidence[]; conflicts: Set<string> };
const categories = new Map<ReceiptFact['kind'], Category>([
  ['flight_order', 'flight'], ['hotel_order', 'hotel'], ['rail_ticket', 'rail'], ['taxi_receipt', 'taxi'], ['meal_receipt', 'meal'],
]);
const supporting = new Map<ReceiptFact['kind'], Category>([
  ['flight_itinerary', 'flight'], ['flight_change', 'flight'], ['hotel_invoice', 'hotel'], ['itinerary_sheet', 'taxi'],
]);
const normalize = (value?: string) => value?.normalize('NFKC').toUpperCase().replace(/\s+/g, '') ?? '';

function reference(item: Evidence) {
  const fact = item.fact;
  if (!fact) return '';
  if (fact.kind === 'payment' && fact.paymentRef) return `payment:${normalize(fact.paymentRef)}`;
  if (fact.documentRef) return `${fact.kind}:${normalize(fact.documentRef)}`;
  if (categories.has(fact.kind) && fact.orderRef) return `${fact.kind}:${normalize(fact.orderRef)}`;
  return '';
}

export function receiptClaimKeys(fact: ReceiptFact) {
  const evidence = { fact, id: '', attempt: 1, manual: false, requiresReview: false };
  const key = reference(evidence);
  return [...new Set([key, fact.paymentRef ? `payment:${normalize(fact.paymentRef)}` : ''].filter(Boolean))];
}

export function computeSettlementSplit(events: readonly ReceiptEvent[]): SettlementSplit {
  let totalCompanyCostFen = 0;
  let employeeReimburseFen = 0;
  let corporateCardFen = 0;
  let companyDirectFen = 0;
  for (const event of events) {
    const amount = event.eligibleFen;
    if (amount <= 0) continue;
    totalCompanyCostFen += amount;
    const method: PaymentMethod = event.paymentMethod ?? 'personal_advance';
    if (method === 'corporate_card') corporateCardFen += amount;
    else if (method === 'company_direct') companyDirectFen += amount;
    else employeeReimburseFen += amount;
  }
  return { totalCompanyCostFen, employeeReimburseFen, corporateCardFen, companyDirectFen };
}

export function buildReceiptLedger(attachments: readonly ReceiptAttachment[], corrections: readonly ReceiptCorrection[],
  confirmations: Readonly<Record<string, string>>, paymentOverrides: Readonly<Record<string, PaymentMethod>> = {},
  options: { requirePairedTaxiSheet?: boolean } = {}): ReceiptLedger {
  const requirePairedTaxiSheet = options.requirePairedTaxiSheet ?? true;
  const correctionsById = new Map(corrections.map((item) => [item.attachmentId, item]));
  const replacedIds = findRedOffsetReplacedIds(attachments);
  const evidence: Evidence[] = attachments.map((item) => {
    const correction = correctionsById.get(item.id);
    const fields = correction?.attempt === item.attempt ? correction.fields : undefined;
    const fact = fields ? { ...fields, confidence: 'high' as const, locations: {}, issues: [] } : item.fact;
    return { id: item.id, attempt: item.attempt, fact, manual: Boolean(fields), target: correction?.eventId,
      requiresReview: Boolean(!fields && item.status !== 'ready') };
  });
  const metaById = new Map(attachments.map((item) => [item.id, item]));
  const groups = new Map<string, Group>();
  const firstByRef = new Map<string, Evidence>();
  const duplicates = new Map<string, Evidence>();
  for (const item of evidence) {
    if (!item.fact || item.target === null) continue;
    if (replacedIds.has(item.id)) continue;
    const ref = reference(item);
    const previous = ref ? firstByRef.get(ref) : undefined;
    // refund_fee does NOT trigger duplicate conflict against an original rail/flight ticket
    const sameRefIsRefundPair = previous && (item.fact.subtype === 'refund_fee' || previous.fact?.subtype === 'refund_fee')
      && previous.fact?.kind === item.fact.kind;
    if (previous && !sameRefIsRefundPair) duplicates.set(item.id, previous);
    else if (ref && !previous) firstByRef.set(ref, item);
    const category = categories.get(item.fact.kind);
    if (category && (!previous || sameRefIsRefundPair) && !item.target) groups.set(item.id, { anchor: item, category, evidence: [], conflicts: new Set() });
  }

  const unlinked: ReceiptLedger['unlinked'] = [];
  for (const item of evidence) {
    const amountFen = item.fact?.amountFen ?? null;
    if (replacedIds.has(item.id)) {
      unlinked.push({ attachmentId: item.id, amountFen, reason: 'excluded' });
      continue;
    }
    if (item.target === null || !item.fact) {
      unlinked.push({ attachmentId: item.id, amountFen, reason: item.target === null ? 'excluded' : 'unreadable' });
      continue;
    }
    const repeated = duplicates.get(item.id);
    const order = normalize(item.fact.orderRef);
    const expected = supporting.get(item.fact.kind);
    const explicit = item.target ? groups.get(item.target) : undefined;
    const direct = explicit ?? groups.get(repeated?.id ?? item.id);
    const choices = direct ? [direct] : [...groups.values()].filter(({ anchor, category }) => {
      if (item.fact?.kind !== 'payment' && category !== expected) return false;
      if (order) return normalize(anchor.fact?.orderRef) === order;
      return Boolean(item.fact?.serviceDate) && item.fact?.serviceDate === anchor.fact?.serviceDate
        && item.fact?.amountFen !== undefined && item.fact.amountFen === anchor.fact?.amountFen
        && (!item.fact.route || normalize(item.fact.route) === normalize(anchor.fact?.route));
    });
    if (choices.length !== 1) {
      unlinked.push({ attachmentId: item.id, amountFen, reason: choices.length ? 'ambiguous' : 'orphan' });
      continue;
    }
    const group = choices[0]!;
    if (repeated) {
      group.conflicts.add('duplicate_document');
      if (repeated.fact?.amountFen !== amountFen) group.conflicts.add('amount_mismatch');
    } else if (item.id !== group.anchor.id && item.fact.kind !== 'payment' && expected !== group.category) group.conflicts.add('type_mismatch');
    group.evidence.push(item);
  }

  const events = [...groups.values()].map(({ anchor, category, evidence: members, conflicts }): ReceiptEvent => {
    const fact = anchor.fact!;
    const anchorMeta = metaById.get(anchor.id);
    const unique = members.filter(({ id }) => !duplicates.has(id));
    const changes = category === 'flight' ? unique.filter(({ fact: member }) => member?.kind === 'flight_change') : [];
    const amountFen = (fact.amountFen ?? 0) + changes.reduce((sum, item) => sum + (item.fact?.amountFen ?? 0), 0);
    const missing: string[] = [];
    if (category === 'flight' && !unique.some(({ fact }) => fact?.kind === 'flight_itinerary')) missing.push('flight_itinerary');
    if (category === 'hotel' && !unique.some(({ fact }) => fact?.kind === 'hotel_invoice')) missing.push('hotel_invoice');

    // PairedDocumentRule: aggregated ride-hailing e-invoice requires matching itinerary_sheet (governed by tenant config)
    let pairStatus: ReceiptEvent['pairStatus'] = 'not_required';
    if (category === 'taxi' && isAggregatedTaxiReceipt({ name: anchorMeta?.name, sourceKind: anchorMeta?.sourceKind, subtype: anchorMeta?.subtype, fact })) {
      const hasSheet = unique.some(({ fact: m }) => m?.kind === 'itinerary_sheet'
        && (!m.serviceDate || !fact.serviceDate || m.serviceDate === fact.serviceDate)
        && (m.amountFen === undefined || fact.amountFen === undefined || m.amountFen === fact.amountFen));
      if (hasSheet) pairStatus = 'complete';
      else if (requirePairedTaxiSheet) {
        pairStatus = 'incomplete_pair';
        missing.push('INCOMPLETE_PAIR');
      } else {
        pairStatus = 'not_required';
      }
    }

    if (!fact.serviceDate) missing.push('service_date');
    if (fact.amountFen === undefined || changes.some(({ fact }) => fact?.amountFen === undefined)) missing.push('amount');
    if (!reference(anchor)) missing.push('reference');
    if (unique.some(({ requiresReview, fact }) => requiresReview || fact?.confidence !== 'high')) conflicts.add('needs_review');
    if (unique.some(({ fact: member }) => (member?.kind === 'hotel_invoice' || member?.kind === 'flight_itinerary')
      && member.amountFen !== fact.amountFen)) conflicts.add('amount_mismatch');
    if (unique.some(({ fact: member }) => member?.kind === 'payment' && member.amountFen !== fact.amountFen
      && member.amountFen !== amountFen && !changes.some(({ fact }) => fact?.amountFen === member.amountFen))) conflicts.add('amount_mismatch');
    if (unique.some(({ fact: member }) => member?.kind === 'flight_itinerary' && member.serviceDate !== fact.serviceDate)) conflicts.add('date_mismatch');
    if (unique.some(({ fact: member }) => member?.route && fact.route && normalize(member.route) !== normalize(fact.route))) conflicts.add('route_mismatch');
    if (!Number.isSafeInteger(amountFen)) conflicts.add('amount_out_of_range');
    const fingerprint = policyHash(unique.map(({ id, attempt, fact }) => ({ id, attempt, fact })));
    const blocked = missing.length > 0 || [...conflicts].some((reason) => reason !== 'duplicate_document');
    const status = blocked ? 'blocked' : confirmations[anchor.id] === fingerprint ? 'confirmed' : 'ready';
    const paymentMethod: PaymentMethod = paymentOverrides[anchor.id] ?? anchorMeta?.paymentMethod ?? fact.paymentMethod ?? 'personal_advance';
    const subtype = anchorMeta?.subtype ?? fact.subtype;
    const claimKeys = [...new Set(unique.flatMap(({ fact }) => fact ? receiptClaimKeys(fact) : []))].map((key) => policyHash(key));
    return { id: anchor.id, category, date: fact.serviceDate ?? null, endDate: fact.endDate, subcategory: fact.subcategory,
      amountFen: Number.isSafeInteger(amountFen) ? amountFen : 0, eligibleFen: status === 'confirmed' ? amountFen : 0, status,
      missing, conflicts: [...conflicts], fingerprint, claimKeys, paymentMethod, pairStatus,
      ...(subtype && subtype !== 'standard' ? { subtype } : {}),
      evidence: members.map(({ id, fact, manual }) => ({ attachmentId: id, kind: fact!.kind, manual })) };
  }).sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  return { events, unlinked, totalFen: events.reduce((sum, event) => sum + event.eligibleFen, 0) };
}
