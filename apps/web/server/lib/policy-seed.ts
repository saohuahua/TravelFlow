import type { PolicySection } from '@travelflow/shared/policy';
import { PolicyRuleSchema, type PolicyRule } from '@travelflow/shared/protocol';
import type { ScopedVersion } from '@travelflow/ai-core/policy/rules';

export const policyTenant = 'lanxu';
const activeFrom = '2026-01-01';

export interface SeedSection extends PolicySection { topics: string[]; keywords: string[] }
export interface SeedPolicy {
  version: ScopedVersion;
  markdown: string;
  sections: SeedSection[];
  rules: PolicyRule[];
}

function create(versionId: string, familyId: string, title: string, versionLabel: string,
  sections: SeedSection[], rules: PolicyRule[], dates: { from?: string; to?: string; departmentId?: string } = {}): SeedPolicy {
  const version = { tenantId: policyTenant, versionId, familyId, title, versionLabel, departmentId: dates.departmentId ?? null,
    effectiveFrom: dates.from ?? activeFrom, effectiveTo: dates.to ?? null, publishedAt: `${dates.from ?? '2025-12-01'}T00:00:00Z` };
  const cells = sections.filter(({ cell }) => cell);
  const prose = sections.filter(({ cell }) => !cell).map((section) => `## ${section.title}\n\n${section.text}`);
  const matrix = cells.length ? ['## 住宿标准', '', '| 职级 | 城市等级 | 每晚限额 |', '| --- | --- | --- |',
    ...cells.map(({ cell }) => `| ${cell!.levelLabel} | ${cell!.cityLabel} | ¥${cell!.amountFen / 100} |`)].join('\n') : '';
  return { version, markdown: [`# ${title} ${versionLabel}`, ...prose, matrix].filter(Boolean).join('\n\n'),
    sections, rules: rules.map((rule) => PolicyRuleSchema.parse(rule)) };
}

type HotelRow = { levels: string[]; tier: 1 | 2; cap: number };

function hotel(versionId: string, versionLabel: string, rows: HotelRow[], dates: Parameters<typeof create>[6] = {}) {
  const title = dates.departmentId ? '企业解决方案部住宿特则' : '住宿差旅标准';
  const sections = rows.map(({ levels, tier, cap }) => {
    const cityLabel = tier === 1 ? '一线城市' : '二线城市';
    const levelLabel = levels.join('–');
    return { anchorId: `${versionId}:sec-4.2:${levels[0]!.toLowerCase()}-tier${tier}`, title: `${levelLabel} · ${cityLabel}`,
      text: `${levelLabel} 员工在${cityLabel}的住宿限额为 ¥${cap / 100}/晚。住宿按每晚服务日适用制度版本。`,
      cell: { levelLabel, cityLabel, amountFen: cap }, topics: [], keywords: ['酒店', '住宿', '限额', cityLabel, ...levels] };
  });
  const rules: PolicyRule[] = rows.map(({ levels, tier, cap }, index) => ({
    id: `${versionId}:cap:${index + 1}`, versionId, anchorId: sections[index]!.anchorId, slot: 'hotel.cap',
    priority: dates.departmentId ? 20 : 10, category: 'hotel', unit: 'night', effect: { kind: 'capFen', amountFen: cap },
    conditions: [{ field: 'level', op: 'in', values: levels }, { field: 'cityTier', op: 'eq', value: tier },
      ...(dates.departmentId ? [{ field: 'departmentId' as const, op: 'eq' as const, value: dates.departmentId }] : [])],
  }));
  return create(versionId, dates.departmentId ? 'hotel-solutions' : 'hotel', title, versionLabel, sections, rules, dates);
}

function note(familyId: string, title: string, clause: string, text: string, topic: string, keywords: string[],
  rule?: Pick<PolicyRule, 'category' | 'unit' | 'slot' | 'effect' | 'conditions'>) {
  const versionId = `${familyId}-v1`;
  const anchorId = `${versionId}:sec-1`;
  return create(versionId, familyId, title, 'V1', [{ anchorId, title: clause, text, topics: [topic], keywords }],
    rule ? [{ ...rule, id: `${versionId}:rule`, anchorId, versionId, priority: 10 }] : []);
}

export const seedPolicies: SeedPolicy[] = [
  hotel('hotel-v2', 'V2', [{ levels: ['P5', 'P6'], tier: 1, cap: 48_000 }], { from: '2025-01-01', to: activeFrom }),
  hotel('hotel-v3', 'V3', [
    { levels: ['P3', 'P4'], tier: 1, cap: 42_000 }, { levels: ['P3', 'P4'], tier: 2, cap: 35_000 },
    { levels: ['P5', 'P6'], tier: 1, cap: 50_000 }, { levels: ['P5', 'P6'], tier: 2, cap: 40_000 },
    { levels: ['P7', 'P8'], tier: 1, cap: 65_000 }, { levels: ['P7', 'P8'], tier: 2, cap: 52_000 },
  ]),
  hotel('hotel-solutions-v1', 'V1', [{ levels: ['P5', 'P6'], tier: 2, cap: 42_000 }], { departmentId: 'solutions' }),
  note('flight', '机票乘坐标准', '舱位', '员工因公乘坐民航客机可选择经济舱，提交时须保留订票确认。', 'flight', ['机票', '飞机', '经济舱'],
    { category: 'flight', slot: 'flight.class', unit: 'segment', effect: { kind: 'allow' }, conditions: [{ field: 'subcategory', op: 'eq', value: 'economy' }] }),
  note('rail', '铁路出行标准', '座席', '员工可选择高铁或动车二等座，订单应与实际差旅时间一致。', 'rail', ['高铁', '火车', '二等座'],
    { category: 'rail', slot: 'rail.class', unit: 'segment', effect: { kind: 'allow' }, conditions: [{ field: 'subcategory', op: 'eq', value: 'second' }] }),
  note('taxi', '市内交通标准', '打车限额', '演示制度的市内打车限额为 ¥200/笔。打车记录应包含起点、终点和支付凭证。', 'taxi', ['打车', '出租车', '市内交通'],
    { category: 'taxi', slot: 'taxi.cap', unit: 'item', effect: { kind: 'capFen', amountFen: 20_000 }, conditions: [] }),
  note('meal', '差旅餐补标准', '餐补计量', '演示制度的餐补限额为 ¥80/日。餐补按服务日计算，已由接待方提供的同餐不得重复申领。', 'meal', ['餐补', '餐费', '伙食补助'],
    { category: 'meal', slot: 'meal.cap', unit: 'day', effect: { kind: 'capFen', amountFen: 8_000 }, conditions: [{ field: 'subcategory', op: 'eq', value: 'meal' }] }),
  note('entertainment', '差旅招待标准', '招待申请', '因公招待须说明事由、参与人员和项目，并取得财务批准。', 'entertainment', ['招待', '宴请'],
    { category: 'meal', slot: 'entertainment.approval', unit: 'item', effect: { kind: 'requiresApproval', capability: 'expense.exception.approve' },
      conditions: [{ field: 'subcategory', op: 'eq', value: 'entertainment' }] }),
  note('filing', '差旅报销流程', '提交报销', '在差旅结束后整理凭证，按行程提交报销申请。财务退回时按待补件说明重新提交。', 'filing', ['报销流程', '提交报销', '待补件', '补交']),
  note('invoice', '差旅凭证要求', '凭证与关联', '报销应提交与费用对应的发票或可接受的行程单及支付记录。缺少关键材料时应先补件。', 'invoice', ['发票', '凭证', '行程单', '支付记录']),
  note('reschedule', '差旅行程变更', '退改签凭证', '退改签应保留原订单、改签回执和差额支付记录，说明行程变更缘由。', 'reschedule', ['改签', '退票', '延期']),
  note('safety', '差旅安全须知', '紧急情况', '紧急情况先确保人身安全，并向部门应急联系人报告所在城市与联系方式。', 'safety', ['安全', '应急', '紧急']),
  note('itinerary', '差旅计划审批', '超预算', '变更后预计金额超过批准预算的，须提交变更申请并由财务审批。', 'budget', ['超预算', '变更申请', '预算审批']),
  note('booking', '差旅预订说明', '预订顺序', '取得出差审批后预订交通及住宿，记录行程日期与项目。', 'booking', ['预订', '订票', '事前审批']),
  note('advance', '差旅预借说明', '预借申请', '预借应关联通过的差旅审批，并在差旅报销时核销。', 'advance', ['预借', '借款', '核销']),
  note('lodging', '住宿材料说明', '入住与退房', '住宿材料应载明入住、退房日期和实际支付金额。多人订单应附入住人明细。', 'lodging', ['入住', '退房', '住宿材料']),
  note('exchange', '外币费用资料', '原币与汇率', '外币消费应附原币金额、币种和实际支付记录，按企业财务要求提供汇率依据。', 'exchange', ['外币', '汇率', '跨币种']),
  note('archive', '差旅资料归档', '归档范围', '归档时按行程保留审批记录、已确认的费用凭证和复核结果。', 'archive', ['归档', '留档', '保留资料']),
];
