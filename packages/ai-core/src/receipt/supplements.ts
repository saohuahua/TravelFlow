import type { ReceiptPrecheck, SupplementCheck } from '@travelflow/shared/receipt';

const normalize = (ref?: string) => ref?.normalize('NFKC').toUpperCase().replace(/\s+/g, '') ?? '';
function effective(snapshot: ReceiptPrecheck, id: string) {
  return snapshot.corrections?.[id] ?? snapshot.attachments.find(a => a.id === id)?.fact;
}

// Advisory only. A legacy type-only request cannot identify one of several missing events.
export function checkSupplements(kinds: string[], before: ReceiptPrecheck, now: ReceiptPrecheck): SupplementCheck[] {
  return [...new Set(kinds)].map((kind): SupplementCheck => {
    const unmatched: SupplementCheck = { kind, state: 'ambiguous', evidenceIds: [], otherOrders: [] };
    const targets = before.events.filter(e => e.missing.includes(kind));
    const target = targets[0];
    if (targets.length !== 1 || !target) return unmatched;
    const targetRef = effective(before,target.id)?.orderRef;
    if (!normalize(targetRef)) return unmatched;
    const event = now.events.find(e => e.id === target.id && e.category === target.category);
    if (!event || normalize(effective(now,target.id)?.orderRef) !== normalize(targetRef)) return unmatched;
    const candidates = now.attachments.filter(a => effective(now,a.id)?.kind === kind);
    const related = candidates.filter(a => normalize(effective(now,a.id)?.orderRef) === normalize(targetRef));
    const otherOrders = candidates.flatMap(a => {
      const ref = effective(now,a.id)?.orderRef;
      return ref && normalize(ref) !== normalize(targetRef) ? [ref] : [];
    });
    const linked = related.filter(a => event.evidence.some(e => e.attachmentId === a.id && e.kind === kind));
    const proof = linked[0];
    const verified = proof && linked.length === 1 && !event.conflicts.length && !event.missing.includes(kind)
      && event.status === 'confirmed' && proof.status !== 'processing'
      && (now.corrections?.[proof.id] || (proof.status === 'ready' && proof.fact?.confidence === 'high'));
    const processing = now.attachments.some(a => a.status === 'processing' && (!a.fact || related.includes(a)));
    return { kind, targetRef, eventId: target.id, evidenceIds: linked.map(a => a.id), otherOrders,
      state: verified ? 'matched' : processing ? 'processing' : related.length ? 'ambiguous' : 'missing' };
  });
}
