import { z } from 'zod';

/** 工具中心目录。浏览器与 Nitro 共用同一份清单，避免两端各维护一套 key。 */
export const toolGroups = ['before', 'during', 'expenses'] as const;
export type ToolGroup = (typeof toolGroups)[number];
export const toolNeeds = ['none', 'trip', 'plan', 'case'] as const;
export type ToolNeeds = (typeof toolNeeds)[number];
export const toolPlacements = ['panel', 'page', 'conversation'] as const;
export type ToolPlacement = (typeof toolPlacements)[number];

export interface ToolEntry {
  key: string;
  title: string;
  group: ToolGroup;
  needs: ToolNeeds;
  placement: ToolPlacement;
  keywords: string[];
  description: string;
  icon: string;
}

export const toolGroupLabels: Record<ToolGroup, string> = {
  before: '行前',
  during: '途中',
  expenses: '报销',
};

export const travelTools: ToolEntry[] = [
  { key: 'plan', title: '规划出差', group: 'before', needs: 'none', placement: 'page', icon: 'map', description: '从零起草一份出行规划，保存到规划草稿箱', keywords: ['规划', '计划', '行程', '出差'] },
  { key: 'templates', title: '常用模板', group: 'before', needs: 'none', placement: 'page', icon: 'copy', description: '复用已有草稿并另存为新规划', keywords: ['模板', '复制', '草稿', '计划'] },
  { key: 'agenda', title: '日程与日历', group: 'before', needs: 'plan', placement: 'page', icon: 'calendar', description: '打开规划草稿按天查看、检查冲突并导出日历', keywords: ['日程', '日历', '冲突', '时间'] },
  { key: 'packing', title: '出发前清单', group: 'before', needs: 'plan', placement: 'page', icon: 'list', description: '勾选证件、材料与票据准备项', keywords: ['清单', '证件', '材料', '打包'] },
  { key: 'policy', title: '差标与预算', group: 'before', needs: 'none', placement: 'panel', icon: 'scale', description: '查本人差标、制度出处与住宿标准试算', keywords: ['差标', '制度', '住宿标准', '预算'] },

  { key: 'next-stop', title: '下一站', group: 'during', needs: 'trip', placement: 'panel', icon: 'navigation', description: '查看当前行程的日期与地点，复制地址', keywords: ['下一站', '今天', '时间', '地点', '地址'] },
  { key: 'transport', title: '交通与酒店', group: 'during', needs: 'trip', placement: 'panel', icon: 'tram', description: '查看行程交通、住宿与费用概览', keywords: ['交通', '酒店', '机票', '高铁', '住宿'] },
  { key: 'map', title: '打开地图', group: 'during', needs: 'trip', placement: 'panel', icon: 'pin', description: '复制目的地地址或打开授权地图入口', keywords: ['地图', '地址', '导航', '定位'] },
  { key: 'notes', title: '行程备注', group: 'during', needs: 'trip', placement: 'panel', icon: 'note', description: '按日期记录仅自己可见的行程备注', keywords: ['备注', '笔记', '提醒', '便签'] },
  { key: 'help', title: '差旅帮助', group: 'during', needs: 'none', placement: 'panel', icon: 'life-buoy', description: '查看差旅支持入口与应急说明', keywords: ['帮助', '联系方式', '应急', '支持'] },
  { key: 'changes', title: '变更核对', group: 'during', needs: 'trip', placement: 'panel', icon: 'list', description: '对照原计划、试算与批准记录，维护个人核对项', keywords: ['变更', '改签', '待办', '核对', '审批'] },
  { key: 'weather', title: '天气与交通动态', group: 'during', needs: 'trip', placement: 'panel', icon: 'cloud', description: '查看当前行程可用动态；实时数据未接入时如实说明', keywords: ['天气', '航班', '动态', '实时'] },

  { key: 'quick-note', title: '个人消费速记', group: 'expenses', needs: 'trip', placement: 'panel', icon: 'coins', description: '记录个人费用，仅自己可见，不计入报销', keywords: ['记账', '花费', '小额', '个人'] },
  { key: 'wallet', title: '票夹与重复检查', group: 'expenses', needs: 'trip', placement: 'panel', icon: 'wallet', description: '查看已上传票据与重复疑似提示', keywords: ['票据', '重复', '票夹', '凭证'] },
  { key: 'missing', title: '缺票与补件', group: 'expenses', needs: 'trip', placement: 'panel', icon: 'file', description: '定位待补票据与退回补件说明', keywords: ['缺票', '补件', '退回', '凭证'] },
  { key: 'progress', title: '报销与审批进度', group: 'expenses', needs: 'trip', placement: 'panel', icon: 'activity', description: '汇总本人待办、等待与近期单据状态', keywords: ['进度', '审批', '报销', '状态'] },
  { key: 'summary', title: '说明与分享', group: 'expenses', needs: 'trip', placement: 'panel', icon: 'share', description: '脱敏预览后复制行程或费用说明', keywords: ['复制', '说明', '分享', '摘要'] },
];

export function findTool(key: string | null | undefined): ToolEntry | undefined {
  if (!key) return undefined;
  return travelTools.find((tool) => tool.key === key);
}

export function toolsForGroup(group: ToolGroup): ToolEntry[] {
  return travelTools.filter((tool) => tool.group === group);
}

/** 个人工具条目。所有写入只允许员工自己的正式行程与本人内容。 */
export const personalItemKinds = ['check', 'note', 'expense'] as const;
export type PersonalItemKind = (typeof personalItemKinds)[number];

export interface PersonalItem {
  id: string;
  tripId: string;
  kind: PersonalItemKind;
  itemKey: string | null;
  sourceVersion: number | null;
  title: string;
  note: string;
  businessDate: string | null;
  amountFen: number | null;
  done: boolean;
  version: number;
  updatedAt: string;
}

const resourceId = z.string().trim().min(1).max(160);
const shortTitle = z.string().trim().min(1).max(120);
const longText = z.string().trim().max(1000);
const optionalNote = z.string().trim().max(500).optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const PersonalItemCreateSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('check'),
    tripId: resourceId,
    itemKey: resourceId,
    sourceVersion: z.int().min(0).max(1_000_000),
    title: shortTitle,
    done: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('note'),
    tripId: resourceId,
    title: shortTitle,
    note: longText.optional(),
    businessDate: day.optional(),
  }),
  z.strictObject({
    kind: z.literal('expense'),
    tripId: resourceId,
    title: shortTitle,
    amountFen: z.int().positive().max(100_000_000),
    businessDate: day,
    note: optionalNote,
  }),
]);

export const PersonalItemUpdateSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  action: z.enum(['check', 'correct', 'withdraw']),
  done: z.boolean().optional(),
  title: shortTitle.optional(),
  note: longText.optional(),
  businessDate: day.optional(),
  amountFen: z.int().positive().max(100_000_000).optional(),
});

export const shortcutResourceTypes = ['tool', 'trip', 'plan'] as const;
export type ShortcutResourceType = (typeof shortcutResourceTypes)[number];

export const ShortcutPatchSchema = z.strictObject({
  resourceType: z.enum(shortcutResourceTypes),
  resourceId: resourceId,
  action: z.enum(['pin', 'unpin', 'open']),
});

export interface ShortcutItem {
  resourceType: ShortcutResourceType;
  resourceId: string;
  pinned: boolean;
  lastOpenedAt: string | null;
  title: string;
  to: string;
  version: number;
}

export const meSearchKinds = ['trip', 'session', 'policy', 'plan', 'tool'] as const;
export type MeSearchKind = (typeof meSearchKinds)[number];

export const MeSearchSchema = z.strictObject({
  query: z.string().trim().min(1).max(120),
  kinds: z.array(z.enum(meSearchKinds)).max(5).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.int().min(1).max(30).optional(),
});

export interface MeSearchResult {
  id: string;
  kind: MeSearchKind;
  title: string;
  meta: string;
  to: string;
}
