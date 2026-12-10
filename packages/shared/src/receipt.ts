import { z } from 'zod';

export const receiptKinds = ['flight_order', 'flight_itinerary', 'flight_change', 'hotel_order', 'hotel_invoice',
  'payment', 'rail_ticket', 'taxi_receipt', 'meal_receipt', 'unknown'] as const;
export const receiptKindLabels = {
  flight_order: '机票订单', flight_itinerary: '机票行程单', flight_change: '改签回执', hotel_order: '酒店订单',
  hotel_invoice: '酒店发票', payment: '支付记录', rail_ticket: '火车票', taxi_receipt: '打车票据', meal_receipt: '餐饮凭证', unknown: '未识别',
} as const;
const reference = z.string().regex(/^[\p{L}\p{N} _./-]{1,80}$/u);
const position = z.number().min(0).max(1);
const receiptLocation = z.strictObject({ page: z.int().min(1).max(12), line: z.int().positive().optional(),
  region: z.tuple([position, position, position, position]).refine(([x, y, width, height]) =>
    width > 0 && height > 0 && x + width <= 1 && y + height <= 1).optional() });

export const ReceiptFieldsSchema = z.strictObject({
  kind: z.enum(receiptKinds),
  serviceDate: z.iso.date().optional(),
  amountFen: z.int().nonnegative().optional(),
  orderRef: reference.optional(),
  documentRef: reference.optional(),
  paymentRef: reference.optional(),
  route: reference.optional(),
  confidence: z.enum(['high', 'low']),
  locations: z.partialRecord(z.enum(['kind', 'serviceDate', 'amountFen', 'orderRef', 'documentRef', 'paymentRef', 'route']), receiptLocation),
});
export type ReceiptFields = z.infer<typeof ReceiptFieldsSchema>;
export type ReceiptFact = ReceiptFields & { issues: string[] };
export type ReceiptMime = 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg';
export type ReceiptSource = { mode: 'local' | 'mock' | 'live'; provider: string; model?: string; fallbackFrom?: string };
export type ReceiptExtraction = { status: 'ready' | 'needs_review' | 'failed'; source: ReceiptSource; fact?: ReceiptFact; errorCode?: string };
export interface ReceiptAttachment {
  id: string;
  name: string;
  mime: ReceiptMime;
  size: number;
  status: ReceiptExtraction['status'] | 'processing';
  attempt: number;
  source?: ReceiptSource;
  fact?: ReceiptFact;
  errorCode?: string;
}

export const ReceiptRetrySchema = z.strictObject({ expectedAttempt: z.int().positive() });
