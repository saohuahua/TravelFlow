import { createHash } from 'node:crypto';
import type { AuditRiskSignal, ReceiptAttachment, ReceiptPrecheck } from '@travelflow/shared/receipt';

export interface RiskInput {
  trip: { fromCity: string; toCity: string; startDate: string; endDate: string };
  attachments: readonly ReceiptAttachment[];
}

const KNOWN_CITIES = ['上海', '北京', '深圳', '广州', '杭州', '成都', '南京', '武汉', '西安', '苏州', '重庆', '天津', '厦门', '青岛', '长沙'];

function extractCity(text?: string): string | undefined {
  if (!text) return undefined;
  return KNOWN_CITIES.find((city) => text.includes(city));
}

function splitDocSerial(ref?: string): { prefix: string; num: bigint } | null {
  if (!ref) return null;
  const match = ref.trim().toUpperCase().match(/^(.*?)(\d{3,})$/);
  if (!match) return null;
  return { prefix: match[1] ?? '', num: BigInt(match[2]!) };
}

/**
 * Deterministic audit risk profiling engine.
 * Signals:
 * - OFF_ROUTE_CITY: receipt city doesn't match trip fromCity/toCity
 * - ODD_HOUR_LOCAL_TAXI: taxi receipt occurred between 22:00 and 05:59
 * - ROUND_AMOUNT_CLUSTER: >= 2 valid receipts with round ¥100 multiples (>= ¥100)
 * - SERIAL_INVOICE_NUMBER: >= 2 invoices sharing prefix with consecutive numbers (diff <= 2)
 * - PRE_TRIP_INVOICE: non-advance transport invoice issued strictly before trip startDate
 */
export function computeAuditRiskSignals(input: RiskInput): AuditRiskSignal[] {
  const signals: AuditRiskSignal[] = [];
  const active = input.attachments.filter((att) => att.fact && !att.isVoided && !att.isRedOffset && !att.fact.isVoided && !att.fact.isRedOffset);

  // 1. OFF_ROUTE_CITY
  const offRouteIds: string[] = [];
  const allowedCities = new Set([input.trip.fromCity, input.trip.toCity]);
  for (const att of active) {
    const city = extractCity(`${att.fact?.route ?? ''} ${att.name}`);
    if (city && !allowedCities.has(city)) offRouteIds.push(att.id);
  }
  if (offRouteIds.length) {
    signals.push({
      code: 'OFF_ROUTE_CITY',
      severity: 'high',
      message: `发现 ${offRouteIds.length} 份票据涉及非本次行程城市（允许：${input.trip.fromCity}/${input.trip.toCity}）`,
      targetIds: offRouteIds,
    });
  }

  // 2. ODD_HOUR_LOCAL_TAXI
  const oddTaxiIds: string[] = [];
  for (const att of active) {
    if (att.fact?.kind !== 'taxi_receipt') continue;
    const occurred = att.fact.occurredAt;
    const timeMatch = occurred?.match(/T(\d{2}):(\d{2})/);
    if (!timeMatch) continue;
    const hour = Number(timeMatch[1]);
    if (hour >= 22 || hour < 6) oddTaxiIds.push(att.id);
  }
  if (oddTaxiIds.length) {
    signals.push({
      code: 'ODD_HOUR_LOCAL_TAXI',
      severity: 'warn',
      message: `发现 ${oddTaxiIds.length} 笔深夜/凌晨打车记录（22:00–05:59），建议核对乘车事由`,
      targetIds: oddTaxiIds,
    });
  }

  // 3. ROUND_AMOUNT_CLUSTER
  const roundIds = active
    .filter((att) => {
      const fen = att.fact?.amountFen;
      return fen !== undefined && fen >= 10_000 && fen % 10_000 === 0 && att.fact?.kind !== 'hotel_order' && att.fact?.kind !== 'hotel_invoice';
    })
    .map((att) => att.id);
  if (roundIds.length >= 2) {
    signals.push({
      code: 'ROUND_AMOUNT_CLUSTER',
      severity: 'warn',
      message: `存在 ${roundIds.length} 笔整百元消费（≥¥100），建议复核明细与真实性`,
      targetIds: roundIds,
    });
  }

  // 4. SERIAL_INVOICE_NUMBER
  const byPrefix = new Map<string, { id: string; num: bigint }[]>();
  for (const att of active) {
    if (att.fact?.kind === 'payment' || att.fact?.kind === 'itinerary_sheet') continue;
    const parts = splitDocSerial(att.fact?.documentRef);
    if (!parts) continue;
    const list = byPrefix.get(parts.prefix) ?? [];
    list.push({ id: att.id, num: parts.num });
    byPrefix.set(parts.prefix, list);
  }
  const serialIds = new Set<string>();
  for (const list of byPrefix.values()) {
    const sorted = [...list].sort((a, b) => (a.num < b.num ? -1 : a.num > b.num ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) {
      const diff = sorted[i]!.num - sorted[i - 1]!.num;
      if (diff >= BigInt(1) && diff <= BigInt(2)) {
        serialIds.add(sorted[i - 1]!.id);
        serialIds.add(sorted[i]!.id);
      }
    }
  }
  if (serialIds.size) {
    signals.push({
      code: 'SERIAL_INVOICE_NUMBER',
      severity: 'high',
      message: `检测到 ${serialIds.size} 份发票号码连续/近似连号，存在拆票或代开风险`,
      targetIds: [...serialIds],
    });
  }

  // 5. PRE_TRIP_INVOICE
  const preTripIds: string[] = [];
  for (const att of active) {
    const kind = att.fact?.kind;
    if (!kind || kind === 'flight_order' || kind === 'flight_itinerary' || kind === 'rail_ticket' || kind === 'hotel_order') continue;
    const date = att.fact?.serviceDate;
    if (date && date < input.trip.startDate) preTripIds.push(att.id);
  }
  if (preTripIds.length) {
    signals.push({
      code: 'PRE_TRIP_INVOICE',
      severity: 'warn',
      message: `发现 ${preTripIds.length} 份费用发生日早于行程出发日（${input.trip.startDate}）`,
      targetIds: preTripIds,
    });
  }

  return signals;
}

export function isGreenPoolEligible(precheck: ReceiptPrecheck, signals: readonly AuditRiskSignal[]): boolean {
  if (signals.length > 0) return false;
  if (precheck.warnings.length > 0) return false;
  if ((precheck.incompletePairCount ?? 0) > 0) return false;
  if (precheck.events.some((ev) => ev.status !== 'confirmed' || ev.missing.length > 0 || ev.conflicts.length > 0)) return false;
  return true;
}

/** Deterministic seeded sampling hash in [0, 9999] (basis points). */
export function samplingBucketBps(seed: string, caseId: string): number {
  const digest = createHash('sha256').update(`${seed}:${caseId}`).digest();
  return digest.readUInt32BE(0) % 10_000;
}

export function shouldHoldForRandomAudit(seed: string, caseId: string, rateBps = 1000): boolean {
  if (rateBps <= 0) return false;
  if (rateBps >= 10_000) return true;
  return samplingBucketBps(seed, caseId) < rateBps;
}
