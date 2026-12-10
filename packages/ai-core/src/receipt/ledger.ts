import type { ReceiptAttachment, ReceiptCorrection, ReceiptEvent, ReceiptFact, ReceiptLedger } from '@travelflow/shared/receipt';
import { policyHash } from '../policy/rules.ts';

type Category = ReceiptEvent['category'];
type Evidence = { id: string; attempt: number; fact?: ReceiptFact; manual: boolean; requiresReview: boolean; target?: string | null };
type Group = { anchor: Evidence; category: Category; evidence: Evidence[]; conflicts: Set<string> };
const categories = new Map<ReceiptFact['kind'], Category>([
  ['flight_order', 'flight'], ['hotel_order', 'hotel'], ['rail_ticket', 'rail'], ['taxi_receipt', 'taxi'], ['meal_receipt', 'meal'],
]);
const supporting = new Map<ReceiptFact['kind'], Category>([
  ['flight_itinerary', 'flight'], ['flight_change', 'flight'], ['hotel_invoice', 'hotel'],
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

export function buildReceiptLedger(attachments: readonly ReceiptAttachment[], corrections: readonly ReceiptCorrection[],
  confirmations: Readonly<Record<string, string>>): ReceiptLedger {
  const correctionsById = new Map(corrections.map((item) => [item.attachmentId, item]));
  const evidence: Evidence[] = attachments.map((item) => {
    const correction = correctionsById.get(item.id);
    const fields = correction?.attempt === item.attempt ? correction.fields : undefined;
    const fact = fields ? { ...fields, confidence: 'high' as const, locations: {}, issues: [] } : item.fact;
    return { id: item.id, attempt: item.attempt, fact, manual: Boolean(fields), target: correction?.eventId,
      requiresReview: Boolean(!fields && item.status !== 'ready') };
  });
  const groups = new Map<string, Group>();
  const firstByRef = new Map<string, Evidence>();
  const duplicates = new Map<string, Evidence>();
  for (const item of evidence) {
    if (!item.fact || item.target === null) continue;
    const ref = reference(item);
    const previous = ref ? firstByRef.get(ref) : undefined;
    if (previous) duplicates.set(item.id, previous);
    else if (ref) firstByRef.set(ref, item);
    const category = categories.get(item.fact.kind);
    if (category && !previous && !item.target) groups.set(item.id, { anchor: item, category, evidence: [], conflicts: new Set() });
  }

  const unlinked: ReceiptLedger['unlinked'] = [];
  for (const item of evidence) {
    const amountFen = item.fact?.amountFen ?? null;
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
    const unique = members.filter(({ id }) => !duplicates.has(id));
    const changes = category === 'flight' ? unique.filter(({ fact: member }) => member?.kind === 'flight_change') : [];
    const amountFen = (fact.amountFen ?? 0) + changes.reduce((sum, item) => sum + (item.fact?.amountFen ?? 0), 0);
    const missing: string[] = [];
    if (category === 'flight' && !unique.some(({ fact }) => fact?.kind === 'flight_itinerary')) missing.push('flight_itinerary');
    if (category === 'hotel' && !unique.some(({ fact }) => fact?.kind === 'hotel_invoice')) missing.push('hotel_invoice');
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
    const claimKeys = [...new Set(unique.flatMap(({ fact }) => fact ? receiptClaimKeys(fact) : []))].map((key) => policyHash(key));
    return { id: anchor.id, category, date: fact.serviceDate ?? null, endDate: fact.endDate, subcategory: fact.subcategory,
      amountFen: Number.isSafeInteger(amountFen) ? amountFen : 0, eligibleFen: status === 'confirmed' ? amountFen : 0, status,
      missing, conflicts: [...conflicts], fingerprint, claimKeys,
      evidence: members.map(({ id, fact, manual }) => ({ attachmentId: id, kind: fact!.kind, manual })) };
  }).sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  return { events, unlinked, totalFen: events.reduce((sum, event) => sum + event.eligibleFen, 0) };
}
