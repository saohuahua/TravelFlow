import {
  ReceiptFieldsSchema,
  type BillMatchSuggestion,
  type BillRecord,
  type InvoiceSourceKind,
  type ReceiptAttachment,
  type ReceiptExtraction,
  type ReceiptFields,
  type ReceiptSubtype,
} from '@travelflow/shared/receipt';

const AGGREGATED_TAXI_PATTERN = /滴滴|高德|曹操|T3出行|享道|美团打车|花小猪|阳光出行|首汽约车|网约车|聚合|打车电子发票|客运服务费|出行服务/i;
const ITINERARY_SHEET_PATTERN = /行程单|网约车行程单|高德打车行程|滴滴出行行程|聚合行程单|打车行程明细|行程起止|itinerary[_\s-]?sheet/i;
const REFUND_FEE_PATTERN = /退票费|改签手续费|退改签|退改手续费|变更费|客票退票|铁路退票|refund[_\s-]?fee/i;
const RED_OFFSET_PATTERN = /红字|红冲|负数发票|销项负数|red[_\s-]?offset/i;
const VOIDED_PATTERN = /作废|已作废|voided/i;

export function parseYuanToFen(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[¥￥,，\s元]/g, '').replace(/^CNY/i, '');
  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const match = unsigned.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return undefined;
  const fen = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(fen) || fen > Math.floor(Number.MAX_SAFE_INTEGER / 64)) return undefined;
  return fen;
}

export function isNegativeMoney(raw?: string): boolean {
  if (!raw) return false;
  return /[-−]\s*(?:¥|￥)?\s*\d/.test(raw.trim());
}

export function normalizeDateString(raw?: string): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (!match) return undefined;
  const candidate = `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`;
  return ReceiptFieldsSchema.shape.serviceDate.safeParse(candidate).success ? candidate : undefined;
}

export function classifyInvoiceKindAndSubtype(
  text: string,
  fileName = '',
): { kind: ReceiptFields['kind']; subtype: ReceiptSubtype } {
  const combined = `${fileName}\n${text}`;
  if (ITINERARY_SHEET_PATTERN.test(combined) && !/电子普通发票|增值税|价税合计|发票号码/.test(text)) {
    return { kind: 'itinerary_sheet', subtype: 'itinerary_sheet' };
  }
  if (REFUND_FEE_PATTERN.test(combined)) {
    const kind: ReceiptFields['kind'] = /火车|铁路|12306|高铁|动车|rail/i.test(combined) ? 'rail_ticket' : 'flight_change';
    return { kind, subtype: 'refund_fee' };
  }
  if (/住宿|酒店|宾馆|旅店|hotel/i.test(combined)) return { kind: 'hotel_invoice', subtype: 'standard' };
  if (/铁路|火车|高铁|动车|12306|rail/i.test(combined)) return { kind: 'rail_ticket', subtype: 'standard' };
  if (/航空运输电子客票行程单|机票行程单/.test(combined)) return { kind: 'flight_itinerary', subtype: 'standard' };
  if (/机票|航空|航班|flight/i.test(combined)) return { kind: 'flight_order', subtype: 'standard' };
  if (AGGREGATED_TAXI_PATTERN.test(combined)) return { kind: 'taxi_receipt', subtype: 'aggregated_taxi' };
  if (/打车|出租车|客运服务|taxi/i.test(combined)) return { kind: 'taxi_receipt', subtype: 'standard' };
  if (/餐饮|餐费|餐厅|外卖|meal/i.test(combined)) return { kind: 'meal_receipt', subtype: 'standard' };
  return { kind: 'unknown', subtype: 'standard' };
}

export function isAggregatedTaxiReceipt(item: {
  name?: string;
  sourceKind?: InvoiceSourceKind;
  subtype?: ReceiptSubtype;
  fact?: { kind?: string; subtype?: ReceiptSubtype; route?: string; documentRef?: string };
}): boolean {
  if (item.fact?.kind !== 'taxi_receipt') return false;
  if (item.subtype === 'aggregated_taxi' || item.fact.subtype === 'aggregated_taxi') return true;
  if (item.sourceKind && ['native_xml', 'native_ofd', 'native_pdf'].includes(item.sourceKind)) return true;
  return AGGREGATED_TAXI_PATTERN.test(`${item.name ?? ''} ${item.fact.route ?? ''}`);
}

export type XmlTagMap = Map<string, string[]>;

/** Minimal strict fallback XML tag extractor (no doctype/entity expansion) for pure Node tests. */
export function extractXmlTagsFallback(xml: string): XmlTagMap {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML doctype/entity disallowed');
  const map: XmlTagMap = new Map();
  const tagRegex = /<(?:[a-zA-Z0-9_-]+:)?([a-zA-Z0-9_\u4e00-\u9fa5-]+)(?:\s[^>]*)?>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?\1>/g;
  for (const match of xml.matchAll(tagRegex)) {
    const key = match[1]!.trim().toLowerCase();
    const val = match[2]!.trim();
    if (!val) continue;
    const list = map.get(key) ?? [];
    list.push(val);
    map.set(key, list);
  }
  return map;
}

function firstTag(map: XmlTagMap, names: readonly string[]): string | undefined {
  for (const name of names) {
    const values = map.get(name.toLowerCase());
    if (values?.length && values[0]?.trim()) return values[0].trim();
  }
  return undefined;
}

function safeRef(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().slice(0, 80);
  return /^[\p{L}\p{N} _./-]{1,80}$/u.test(trimmed) ? trimmed : undefined;
}

function safeTaxId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9]{10,25}$/.test(normalized) ? normalized : undefined;
}

export function parseNativeInvoiceFromTagMap(
  tags: XmlTagMap,
  rawText: string,
  sourceKind: 'native_xml' | 'native_ofd' | 'native_pdf',
  fileName = '',
): ReceiptExtraction {
  const totalRaw = firstTag(tags, [
    'TaxInclusiveTotalAmount', 'TotalAmount', 'TotalTax-includedAmount', 'jshj', '价税合计', 'amount', 'HjJeSe',
    'TotalAmWithTax', 'TaxIncludedAmount',
  ]);
  const taxRaw = firstTag(tags, ['TotalTaxAm', 'TaxAmount', 'se', '税额', 'TotalTax', 'HjSe']);
  const docRefRaw = firstTag(tags, ['InvoiceNumber', 'Fphm', '发票号码', 'EIid', 'DocId', 'DigitalInvoiceNumber', 'fpNo']);
  const issueRaw = firstTag(tags, ['IssueTime', 'Kprq', '开票日期', 'IssueDate', 'RequestTime', 'CreateDate']);
  const buyerTaxRaw = firstTag(tags, ['BuyerIdNum', 'GmfNsrsbh', '购买方税号', 'BuyerTaxNo', 'BuyerUscc']);
  const sellerTaxRaw = firstTag(tags, ['SellerIdNum', 'XsfNsrsbh', '销售方税号', 'SellerTaxNo', 'SellerUscc']);
  const itemNames = [
    ...(tags.get('itemname') ?? []),
    ...(tags.get('xmmc') ?? []),
    ...(tags.get('goodname') ?? []),
    ...(tags.get('spmc') ?? []),
    ...(tags.get('货物或应税劳务名称') ?? []),
  ].join(' ');
  const sellerName = firstTag(tags, ['SellerName', 'XsfMc', '销售方名称']) ?? '';
  const remark = firstTag(tags, ['Remark', 'Bz', '备注']) ?? '';
  const redFlagRaw = firstTag(tags, ['RedOffset', 'IsRed', 'Hc', 'BlueOrRed', 'InvoiceStatus', 'Status']) ?? '';
  const replacedByRaw = firstTag(tags, ['ReplacedBy', 'NewInvoiceNumber', 'OriginalInvoiceNumber', 'Ydfphm', '对应正数发票号码']);
  const routeRaw = firstTag(tags, ['Route', 'City', 'TravelRoute', 'TripRoute', 'DepartureCity']);

  const amountFen = parseYuanToFen(totalRaw);
  const taxFen = parseYuanToFen(taxRaw);
  const serviceDate = normalizeDateString(issueRaw);
  const documentRef = safeRef(docRefRaw);
  const buyerTaxId = safeTaxId(buyerTaxRaw);
  const sellerTaxId = safeTaxId(sellerTaxRaw);
  const replacedByDocRef = safeRef(replacedByRaw);
  const occurredAt = issueRaw?.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/)?.[0]?.replace(' ', 'T');

  const isRedOffset = isNegativeMoney(totalRaw) || RED_OFFSET_PATTERN.test(`${redFlagRaw}\n${remark}\n${rawText}`) || redFlagRaw === 'red';
  const isVoided = VOIDED_PATTERN.test(`${redFlagRaw}\n${remark}`);

  const classified = classifyInvoiceKindAndSubtype(`${itemNames}\n${sellerName}\n${remark}\n${rawText}`, fileName);
  const issues: string[] = [];
  if (classified.kind === 'unknown') issues.push('type_missing');
  if (!serviceDate) issues.push('date_missing');
  if (amountFen === undefined) issues.push('amount_missing');
  if (!documentRef) issues.push('reference_missing');

  const fieldConfidence: NonNullable<ReceiptFields['fieldConfidence']> = {};
  if (classified.kind !== 'unknown') fieldConfidence.kind = 'high';
  if (serviceDate) fieldConfidence.serviceDate = 'high';
  if (amountFen !== undefined) fieldConfidence.amountFen = 'high';
  if (documentRef) fieldConfidence.documentRef = 'high';

  const parsed = ReceiptFieldsSchema.parse({
    kind: classified.kind,
    ...(serviceDate ? { serviceDate } : {}),
    ...(amountFen !== undefined ? { amountFen } : {}),
    ...(documentRef ? { documentRef } : {}),
    ...(safeRef(routeRaw) ? { route: safeRef(routeRaw) } : {}),
    ...(taxFen !== undefined ? { taxFen } : {}),
    ...(buyerTaxId ? { buyerTaxId } : {}),
    ...(sellerTaxId ? { sellerTaxId } : {}),
    ...(isRedOffset ? { isRedOffset: true } : {}),
    ...(isVoided ? { isVoided: true } : {}),
    ...(replacedByDocRef ? { replacedByDocRef } : {}),
    ...(classified.subtype !== 'standard' ? { subtype: classified.subtype } : {}),
    ...(occurredAt ? { occurredAt } : {}),
    confidence: issues.length ? 'low' : 'high',
    fieldConfidence,
    locations: {
      ...(amountFen !== undefined ? { amountFen: { page: 1, line: 1 } } : {}),
      ...(documentRef ? { documentRef: { page: 1, line: 1 } } : {}),
      ...(serviceDate ? { serviceDate: { page: 1, line: 1 } } : {}),
    },
  });

  return {
    status: issues.length ? 'needs_review' : 'ready',
    source: { mode: 'local', provider: sourceKind, sourceKind },
    fact: { ...parsed, issues },
  };
}

export function parseNativeInvoiceXml(
  xmlText: string,
  sourceKind: 'native_xml' | 'native_ofd' = 'native_xml',
  fileName = '',
  extractTags: (xml: string) => XmlTagMap = extractXmlTagsFallback,
): ReceiptExtraction {
  const tags = extractTags(xmlText);
  return parseNativeInvoiceFromTagMap(tags, xmlText, sourceKind, fileName);
}

/** Deterministic extraction for Chinese 数电发票 readable PDF text (skips VLM). */
export function parseNativePdfInvoice(
  pages: readonly { page: number; text: string }[],
  fileName = '',
): ReceiptExtraction | null {
  const fullText = pages.map((p) => p.text).join('\n');
  const isEInvoice = /电子发票|增值税|数电|价税合计|发票号码|统一社会信用代码|行程单|退票费|改签手续费/.test(fullText);
  if (!isEInvoice) return null;

  const docMatch = fullText.match(/(?:发票号码|票号|Invoice\s*No)[：:\s]*([0-9A-Za-z-]{6,32})/i);
  const dateMatch = fullText.match(/(?:开票日期|日期|行程日期)[：:\s]*(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)/);
  const totalMatch = fullText.match(/(?:价税合计|小写|合计金额|实付金额|总金额|退票费金额|手续费)[：:\s]*(?:（小写）|\(小写\))?\s*[¥￥]?\s*(-?\d[\d,]*(?:\.\d{1,2})?)/);
  const taxMatch = fullText.match(/(?:税额|合计税额)[：:\s]*[¥￥]?\s*(\d[\d,]*(?:\.\d{1,2})?)/);
  const taxIds = [...fullText.matchAll(/(?:统一社会信用代码|纳税人识别号|税号)[：:\s]*([A-Z0-9]{15,20})/gi)].map((m) => m[1]!.toUpperCase());
  const timeMatch = fullText.match(/(\d{4}-\d{2}-\d{2})[T\s]+(\d{2}:\d{2})/);
  const replacedMatch = fullText.match(/(?:对应正数发票号码|原发票号码|红冲替换)[：:\s]*([0-9A-Za-z-]{6,32})/);
  const cityMatch = fullText.match(/(?:出发城市|乘车城市|城市|线路)[：:\s]*([\p{L}\p{N} _./-]{2,40})/u);

  const classified = classifyInvoiceKindAndSubtype(fullText, fileName);
  const amountFen = parseYuanToFen(totalMatch?.[1]);
  const taxFen = parseYuanToFen(taxMatch?.[1]);
  const serviceDate = normalizeDateString(dateMatch?.[1] ?? timeMatch?.[1]);
  const documentRef = safeRef(docMatch?.[1]);

  if (amountFen === undefined && !documentRef && classified.kind === 'unknown') return null;

  const isRedOffset = isNegativeMoney(totalMatch?.[1]) || RED_OFFSET_PATTERN.test(fullText);
  const isVoided = VOIDED_PATTERN.test(fullText);
  const issues: string[] = [];
  if (classified.kind === 'unknown') issues.push('type_missing');
  if (!serviceDate) issues.push('date_missing');
  if (amountFen === undefined) issues.push('amount_missing');
  if (!documentRef) issues.push('reference_missing');

  const findLine = (needle?: string) => {
    if (!needle) return undefined;
    for (const p of pages) {
      const idx = p.text.split(/\r?\n/).findIndex((line) => line.includes(needle));
      if (idx >= 0) return { page: p.page, line: idx + 1 };
    }
    return { page: 1, line: 1 };
  };

  const parsed = ReceiptFieldsSchema.parse({
    kind: classified.kind,
    ...(serviceDate ? { serviceDate } : {}),
    ...(amountFen !== undefined ? { amountFen } : {}),
    ...(documentRef ? { documentRef } : {}),
    ...(cityMatch?.[1] && safeRef(cityMatch[1]) ? { route: safeRef(cityMatch[1]) } : {}),
    ...(taxFen !== undefined ? { taxFen } : {}),
    ...(taxIds[0] ? { buyerTaxId: safeTaxId(taxIds[0]) } : {}),
    ...(taxIds[1] ? { sellerTaxId: safeTaxId(taxIds[1]) } : {}),
    ...(isRedOffset ? { isRedOffset: true } : {}),
    ...(isVoided ? { isVoided: true } : {}),
    ...(replacedMatch?.[1] && safeRef(replacedMatch[1]) ? { replacedByDocRef: safeRef(replacedMatch[1]) } : {}),
    ...(classified.subtype !== 'standard' ? { subtype: classified.subtype } : {}),
    ...(timeMatch ? { occurredAt: `${timeMatch[1]}T${timeMatch[2]}` } : {}),
    confidence: issues.length ? 'low' : 'high',
    fieldConfidence: {
      ...(classified.kind !== 'unknown' ? { kind: 'high' as const } : {}),
      ...(serviceDate ? { serviceDate: 'high' as const } : {}),
      ...(amountFen !== undefined ? { amountFen: 'high' as const } : {}),
      ...(documentRef ? { documentRef: 'high' as const } : {}),
    },
    locations: {
      ...(amountFen !== undefined && totalMatch?.[1] ? { amountFen: findLine(totalMatch[1]) } : {}),
      ...(documentRef ? { documentRef: findLine(documentRef) } : {}),
      ...(serviceDate ? { serviceDate: findLine(dateMatch?.[1] ?? serviceDate) } : {}),
    },
  });

  return {
    status: issues.length ? 'needs_review' : 'ready',
    source: { mode: 'local', provider: 'native_pdf', sourceKind: 'native_pdf' },
    fact: { ...parsed, issues },
  };
}

/** Parse pasted WeChat Pay / Alipay / bank statement text into structured BillRecords. */
export function parsePaymentBillText(
  rawText: string,
  defaultChannel?: BillRecord['channel'],
): Omit<BillRecord, 'id'>[] {
  const detectedChannel: BillRecord['channel'] = defaultChannel
    ?? (/微信|WeChat|财付通/i.test(rawText) ? 'wechat' : /支付宝|Alipay/i.test(rawText) ? 'alipay' : 'other');
  const results: Omit<BillRecord, 'id'>[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.length < 6) continue;
    const dateMatch = line.match(/(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)/);
    const txDate = normalizeDateString(dateMatch?.[1]);
    if (!txDate) continue;
    const withoutDate = line.replace(dateMatch![0], ' ');
    const amountMatch = withoutDate.match(/[¥￥-]\s*(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*\.\d{1,2})\s*元?/);
    const amountFen = parseYuanToFen(amountMatch?.[1] ?? amountMatch?.[2]);
    if (amountFen === undefined || amountFen === 0) continue;
    const refMatch = line.match(/(?:单号|流水号|ref|TXN)[：:\s]*([A-Za-z0-9_-]{6,40})/i);
    const merchant = line
      .replace(dateMatch?.[0] ?? '', '')
      .replace(amountMatch?.[0] ?? '', '')
      .replace(refMatch?.[0] ?? '', '')
      .replace(/[|,;\t，；]+/g, ' ')
      .trim()
      .slice(0, 80) || '支付记录';
    const lineChannel: BillRecord['channel'] = /微信/i.test(line) ? 'wechat' : /支付宝/i.test(line) ? 'alipay' : detectedChannel;
    results.push({
      channel: lineChannel,
      txDate,
      amountFen,
      merchant,
      ...(refMatch?.[1] ? { paymentRef: refMatch[1] } : {}),
      rawSummary: line.slice(0, 160),
    });
  }
  return results;
}

const DAY_MS = 86_400_000;

/** Fuzzy match payment bills against attachments by exact amount and date within ±1 day. */
export function suggestBillMatches(
  bills: readonly BillRecord[],
  attachments: readonly ReceiptAttachment[],
): BillMatchSuggestion[] {
  const suggestions: BillMatchSuggestion[] = [];
  for (const bill of bills) {
    const billMs = Date.parse(`${bill.txDate}T00:00:00Z`);
    if (!Number.isFinite(billMs)) continue;
    for (const att of attachments) {
      if (!att.fact || att.isVoided || att.isRedOffset || att.fact.kind === 'payment') continue;
      if (att.fact.amountFen !== bill.amountFen || !att.fact.serviceDate) continue;
      const attMs = Date.parse(`${att.fact.serviceDate}T00:00:00Z`);
      if (!Number.isFinite(attMs)) continue;
      const deltaDays = Math.round(Math.abs(attMs - billMs) / DAY_MS);
      if (deltaDays > 1) continue;
      const score = deltaDays === 0 ? 0.96 : 0.84;
      suggestions.push({
        billId: bill.id,
        attachmentId: att.id,
        attachmentName: att.name,
        deltaDays,
        amountFen: bill.amountFen,
        score,
        reason: deltaDays === 0 ? '金额一致且同日' : `金额一致，日期相差 ${deltaDays} 天（±1天容差）`,
      });
    }
  }
  return suggestions.sort((a, b) => b.score - a.score || a.deltaDays - b.deltaDays);
}

/** Identify voided / red-offset invoices that have been replaced by a valid new invoice. */
export function findRedOffsetReplacedIds(attachments: readonly ReceiptAttachment[]): Set<string> {
  const byDocRef = new Map<string, ReceiptAttachment>();
  for (const att of attachments) {
    const ref = att.fact?.documentRef?.normalize('NFKC').toUpperCase();
    if (ref && !att.isVoided && !att.isRedOffset && !att.fact?.isVoided && !att.fact?.isRedOffset) {
      byDocRef.set(ref, att);
    }
  }
  const replaced = new Set<string>();
  for (const att of attachments) {
    const isOld = Boolean(att.isVoided || att.isRedOffset || att.fact?.isVoided || att.fact?.isRedOffset);
    const replacementRef = (att.replacedByDocRef ?? att.fact?.replacedByDocRef)?.normalize('NFKC').toUpperCase();
    if (isOld && (att.replacedByAttachmentId || (replacementRef && byDocRef.has(replacementRef)))) {
      replaced.add(att.id);
    }
  }
  return replaced;
}

export function fieldConfidenceBand(
  field: keyof ReceiptFields['locations'],
  fact?: ReceiptFields,
  issues: readonly string[] = [],
): 'high' | 'medium' | 'low' {
  if (!fact) return 'low';
  if (fact.fieldConfidence?.[field]) return fact.fieldConfidence[field]!;
  if (fact[field] === undefined || fact[field] === 'unknown') return 'low';
  if (issues.some((issue) => issue.startsWith(field.replace('Fen', '').replace('Ref', '').toLowerCase()))) return 'low';
  if (fact.confidence === 'low') return 'medium';
  return 'high';
}

export function redactForEval(value: unknown): string {
  const raw = value === undefined || value === null ? '' : String(value);
  return raw
    .replace(/\b\d{15,20}\b/g, '[NUM_REDACTED]')
    .replace(/[A-Z0-9]{15,20}/gi, '[ID_REDACTED]')
    .slice(0, 48);
}
