/** Only whole commands can supersede an approval. Other text stays consultative. */
export function routeInput(text: string) {
  const s = text.replace(/\s/g, '').replace(/[。？！?!]+$/, '');
  if (/^(怎么|如何|在哪|在哪里)(上传|补传)(发票|凭证|材料)$/.test(s)) return 'upload';
  if (/^(怎么|如何)(提交|申请)报销$/.test(s)) return 'help';
  if (/^(我的|当前|本次)?(行程|差旅)?预算(还剩多少|剩多少|余额|是多少)?$|^查(看)?预算$|^目前行程有哪些已预订费用和预算$/.test(s)) return 'budget';
  if (/^(查|查看|我的|当前)?项目(月度|预算池)?(余额|还剩多少)(是多少)?$/.test(s)) return 'pool';
  if (/^(查|查看|我的|当前)?(行程|差旅)(详情|信息|安排)?$/.test(s)) return 'trip';
  if (/^(查|查看|我的|当前)?(报销|审批|申请|变更)(单)?(进度|状态|到哪了|通过了吗|进展)$/.test(s)) return s.includes('报销') ? 'claim' : 'approval';
  if (/^(?:会议)?(?:延期|推迟|延后)[一二两三四五六七八九十\d]+天(?:[，,]?(?:保留原机票|重新试算|帮我试算方案))?$|^会议改到\d{4}-\d{2}-\d{2}(?:，帮我试算方案)?$/.test(s)) return 'change';
  if (/预算.{0,5}\d|最多.{0,4}\d|控制在\d|最低费用|最便宜|保留原酒店|不换酒店|允许换酒店|最晚.{0,7}(?:到|点)|方案[AB]能省/.test(s)) return 'decision';
  if (/住宿|酒店/.test(s) && /\d+(?:\.\d+)?元|[¥￥]\d+|住几晚|超标怎么办/.test(s) && !/延期|改签|航班|改到/.test(s)) return 'stay';
  if (/制度|差标|住宿标准|限额|报销规定/.test(s)) return 'policy';
  if (/凭证|发票|补件/.test(s)) return 'receipt';
  return 'agent';
}

export function stayLabel(status: string) {
  switch (status) {
    case 'within_limit': return '额度内';
    case 'exceeds_limit': return '超出额度';
    case 'conflicted': return '需核对条款';
    case 'needs_information': return '待补信息';
    default: return '暂无法判断';
  }
}

/** 新会话的三个直查入口。文字与服务端 TurnPlan 共用，避免前后端口径漂移。 */
export const quickTexts = {
  itinerary: '帮我看看行程安排',
  budget: '帮我核对预计费用和批准预算',
  progress: '我有哪些待办和正在审批的单据？',
} as const;
export type TravelQuick = keyof typeof quickTexts;

type Preferences = { latestArrivalMinute?: number; preferSameHotel?: boolean };
type Owner = { tenant: string; actor: string };
type Stored = Owner & Preferences & { expiresAt?: number; trip?: string };
type Choice<T> = { value: T; source: 'turn' | 'trip' | 'personal' };

// Only explicit turn values are wired to the application. Other scopes are for isolated fixtures.
export function resolvePreferences(scope: (Owner & { trip: string; now: number }) | null, turn: Preferences, trip?: Stored, personal?: Stored) {
  const valid = (row?: Stored) => !!scope && row?.tenant === scope.tenant && row.actor === scope.actor
    && (row.expiresAt === undefined || row.expiresAt > scope.now);
  const sources = [
    ['turn', turn], ['trip', valid(trip) && trip?.trip === scope?.trip ? trip : undefined],
    ['personal', valid(personal) && personal?.trip === undefined ? personal : undefined],
  ] as const;
  const out: { latestArrivalMinute?: Choice<number>; preferSameHotel?: Choice<boolean> } = {};
  for (const [source,row] of sources) {
    const minute = row?.latestArrivalMinute;
    if (minute !== undefined && Number.isInteger(minute) && minute >= 0 && minute < 1440)
      out.latestArrivalMinute ??= { value: minute, source };
    if (typeof row?.preferSameHotel === 'boolean') out.preferSameHotel ??= { value: row.preferSameHotel, source };
  }
  return out;
}
import { z } from 'zod';

export const TurnPlanSchema = z.strictObject({
  goal: z.enum(['greet', 'office', 'redirect', 'plan', 'consult', 'trial', 'clarify']),
  reads: z.array(z.enum(['trip', 'budget', 'progress', 'policy', 'receipts'])).max(5),
  subject: z.enum(['none', 'current', 'choose', 'mine']),
  missing: z.array(z.enum(['trip', 'city', 'meeting_date', 'stay_dates', 'return_ticket', 'quote'])).max(6),
  followUp: z.enum(['preview', 'status', 'stop_preview']).optional(),
});

export type TurnPlan = z.infer<typeof TurnPlanSchema>;
