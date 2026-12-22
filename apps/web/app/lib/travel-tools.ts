import { findTool, toolGroupLabels, toolGroups, travelTools, type ToolEntry, type ToolGroup } from '@travelflow/shared/tools';

export { findTool, toolGroupLabels, toolGroups, travelTools };
export type { ToolEntry, ToolGroup };

export function groupTools(group: ToolGroup): ToolEntry[] {
  return travelTools.filter((tool) => tool.group === group);
}

/** 工具中心与「＋」菜单复用的结果页链接。 */
export function toolLink(tool: ToolEntry, tripId?: string): { path: string; query: Record<string, string> } {
  return { path: '/tools', query: { tool: tool.key, ...(tripId ? { trip: tripId } : {}) } };
}
