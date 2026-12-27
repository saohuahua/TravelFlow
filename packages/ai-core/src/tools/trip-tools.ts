import type { PolicySource } from '@travelflow/shared/policy';
import {
  IssueDetailInputSchema,
  IssueDetailResultSchema,
  type IssueDetailInput,
  type IssueDetailResult,
} from '@travelflow/shared/concierge';
import {
  PolicySearchInputSchema,
  PolicySearchOutputSchema,
  TripProposalInput,
  TripProposeOutputSchema,
  TripReadInputSchema,
  TripReadOutputSchema,
  type PolicySearchToolInput,
  type PolicySearchToolOutput,
  type TripProposal,
  type TripProposeOutput,
  type TripReadInput,
  type TripReadOutput,
} from '@travelflow/shared/trip';
import {
  recalculateTripChange,
  resolveTripChange,
  type CachedTripCalculation,
  type TripBaseline,
  type TripConstraints,
  type TripPolicyInput,
} from '../trip/calculate.ts';
import { createToolRegistry, defaultAllowedCapabilities, type ToolContext, type ToolDefinition } from './registry.ts';
import { ToolCallError } from './gateway.ts';

export type { PolicySearchToolInput, PolicySearchToolOutput };

export interface TripToolPort {
  readTrip(signal: AbortSignal, tripId?: string): (TripBaseline & { cityTier?: number }) | null | Promise<(TripBaseline & { cityTier?: number }) | null>;
  hotelPolicy(dates: readonly string[], signal: AbortSignal): TripPolicyInput | Promise<TripPolicyInput>;
  searchPolicy?(input: PolicySearchToolInput, signal: AbortSignal): PolicySearchToolOutput | Promise<PolicySearchToolOutput>;
  readIssueDetail?(input: IssueDetailInput, signal: AbortSignal): IssueDetailResult | Promise<IssueDetailResult>;
}

export type TripProposeOutcome =
  | { kind: 'missing' | 'conflict' | 'no_trip'; constraints?: TripConstraints }
  | {
    kind: 'trial';
    baseline: TripBaseline;
    constraints: TripConstraints;
    policy: TripPolicyInput;
    scenarios: [ReturnType<typeof recalculateTripChange>, ReturnType<typeof recalculateTripChange>];
  };

function stripNullOptionalKeys(raw: unknown, optionalKeys: readonly string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const cleaned = { ...(raw as Record<string, unknown>) };
  for (const key of optionalKeys) {
    if (cleaned[key] === null) delete cleaned[key];
  }
  return cleaned;
}

export function createTripToolRegistry(
  port: TripToolPort,
  options: {
    constraints?: TripConstraints;
    prior?: { baseline: TripBaseline; constraints: TripConstraints; scenarios: readonly (CachedTripCalculation | undefined)[] };
    onOutcome?: (outcome: TripProposeOutcome) => void | Promise<void>;
  } = {},
) {
  const readTool: ToolDefinition<TripReadInput, TripReadOutput> = {
    name: 'trip.read',
    modelName: 'read_trip',
    version: '1.0.0',
    label: '读取差旅行程',
    description: 'Read the authorized employee trip dates, baseline budget, and project balance.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        tripId: { type: 'string' },
      },
    },
    prepareArguments: (raw) => stripNullOptionalKeys(raw, ['tripId']),
    input: TripReadInputSchema,
    output: TripReadOutputSchema,
    capability: 'trip.read',
    effect: 'read',
    timeoutMs: 2_000,
    retryable: true,
    async execute(input, context: ToolContext) {
      if (input.tripId && context.tripId && input.tripId !== context.tripId) {
        throw new ToolCallError('TOOL_FORBIDDEN', '无权读取非当前会话绑定的行程。');
      }
      const baseline = await port.readTrip(context.signal, input.tripId ?? context.tripId);
      if (!baseline) return { found: false };
      return {
        found: true,
        tripId: baseline.tripId,
        version: baseline.version,
        startDate: baseline.startDate,
        endDate: baseline.endDate,
        meetingDate: baseline.meetingDate,
        returnDate: baseline.returnDate,
        ...(baseline.cityTier !== undefined ? { cityTier: baseline.cityTier } : {}),
        budgetFen: baseline.budgetFen,
        projectAvailableFen: baseline.projectAvailableFen,
      };
    },
  };

  const policyTool: ToolDefinition<PolicySearchToolInput, PolicySearchToolOutput> = {
    name: 'policy.search',
    modelName: 'search_policy',
    version: '1.0.0',
    label: '查询差旅制度',
    description: 'Search authorized travel policy rules and versioned citations by topic, date, and city tier.',
    parameters: {
      type: 'object',
      required: ['query'],
      additionalProperties: false,
      properties: {
        query: { type: 'string' },
        serviceDate: { type: 'string' },
        checkOut: { type: 'string' },
        cityTier: { type: 'integer', minimum: 1, maximum: 4 },
      },
    },
    prepareArguments: (raw) => stripNullOptionalKeys(raw, ['serviceDate', 'checkOut', 'cityTier']),
    input: PolicySearchInputSchema,
    output: PolicySearchOutputSchema,
    capability: 'policy.search',
    effect: 'read',
    timeoutMs: 2_500,
    retryable: true,
    async execute(input, context) {
      if (!port.searchPolicy) {
        return {
          coverage: 'unsupported',
          summary: '当前只读制度查询服务未挂载。',
          refs: [],
        };
      }
      return port.searchPolicy(input, context.signal);
    },
  };

  const proposeTool: ToolDefinition<TripProposal, TripProposeOutput> = {
    name: 'trip.propose_change',
    modelName: 'propose_trip_change',
    version: '1.0.0',
    label: '试算行程变更',
    description: 'Read the authorized trip and prepare A/B projections without changing formal trip records.',
    parameters: {
      type: 'object',
      required: ['keepOriginalTicket'],
      additionalProperties: false,
      properties: {
        extendDays: { type: 'integer', minimum: 1, maximum: 366 },
        meetingDate: { type: 'string' },
        keepOriginalTicket: { type: 'boolean' },
        hotelQuoteAFen: { type: 'integer', minimum: 1, maximum: 1_000_000 },
        hotelQuoteBFen: { type: 'integer', minimum: 1, maximum: 1_000_000 },
      },
    },
    prepareArguments(raw) {
      return stripNullOptionalKeys(raw, ['extendDays', 'meetingDate', 'hotelQuoteAFen', 'hotelQuoteBFen', 'hotelQuotes']);
    },
    input: TripProposalInput,
    output: TripProposeOutputSchema,
    capability: 'trip.propose_change',
    effect: 'draft',
    timeoutMs: 2_200,
    retryable: false,
    async execute(parsedInput, context) {
      const baseline = await port.readTrip(context.signal, context.tripId);
      if (!baseline) {
        await options.onOutcome?.({ kind: 'no_trip' });
        return { status: 'no_trip', message: '无可试算行程。' };
      }
      const priorConstraints = options.prior?.constraints;
      const hasExplicitDate = parsedInput.extendDays !== undefined || parsedInput.meetingDate !== undefined;
      const inheritedExtendDays = hasExplicitDate ? parsedInput.extendDays : priorConstraints?.extendDays;
      const inheritedMeetingDate = hasExplicitDate ? parsedInput.meetingDate : priorConstraints?.meetingDate;
      const mergedQuotes = {
        ...priorConstraints?.hotelQuotes,
        ...parsedInput.hotelQuotes,
        ...(parsedInput.hotelQuoteAFen !== undefined ? { A: parsedInput.hotelQuoteAFen } : {}),
        ...(parsedInput.hotelQuoteBFen !== undefined ? { B: parsedInput.hotelQuoteBFen } : {}),
        ...options.constraints?.hotelQuotes,
      };
      const hasQuotes = mergedQuotes.A !== undefined || mergedQuotes.B !== undefined;

      const constraints: TripConstraints = {
        keepOriginalTicket: options.constraints?.keepOriginalTicket ?? parsedInput.keepOriginalTicket,
        ...(options.constraints?.extendDays !== undefined
          ? { extendDays: options.constraints.extendDays }
          : options.constraints?.meetingDate !== undefined
            ? { meetingDate: options.constraints.meetingDate }
            : {
              ...(inheritedExtendDays !== undefined ? { extendDays: inheritedExtendDays } : {}),
              ...(inheritedMeetingDate !== undefined ? { meetingDate: inheritedMeetingDate } : {}),
            }),
        ...(hasQuotes ? { hotelQuotes: mergedQuotes } : {}),
      };
      const prior = options.prior;
      const previousSchedule = prior?.scenarios[0]?.result.nodes.schedule;
      const stableSchedule = previousSchedule && prior
        && baseline.tripId === prior.baseline.tripId && baseline.version === prior.baseline.version
        && baseline.startDate === prior.baseline.startDate && baseline.endDate === prior.baseline.endDate
        && baseline.meetingDate === prior.baseline.meetingDate && baseline.returnDate === prior.baseline.returnDate
        && constraints.extendDays === prior.constraints.extendDays && constraints.meetingDate === prior.constraints.meetingDate
        && constraints.keepOriginalTicket === prior.constraints.keepOriginalTicket;
      const change = stableSchedule ? { kind: 'ready' as const, schedule: previousSchedule } : resolveTripChange(baseline, constraints);
      if (change.kind !== 'ready') {
        await options.onOutcome?.({ kind: change.kind, constraints });
        return {
          status: change.kind,
          message: change.kind === 'conflict' ? '返程日期与保留原机票的要求冲突。' : '变更日期尚待确认。',
        };
      }
      const policy = await port.hotelPolicy(change.schedule.extraNights, context.signal);
      const first = recalculateTripChange(baseline, change.schedule, 'standard', policy, constraints.hotelQuotes?.A, prior?.scenarios[0]);
      const second = recalculateTripChange(baseline, change.schedule, 'agreement', policy, constraints.hotelQuotes?.B, prior?.scenarios[1]);
      await options.onOutcome?.({ kind: 'trial', baseline, constraints, policy, scenarios: [first, second] });

      const refsByAnchor = new Map<string, PolicySource>();
      for (const night of policy.hotelNights) {
        if (night.source && !refsByAnchor.has(night.source.anchorId)) refsByAnchor.set(night.source.anchorId, night.source);
      }

      return {
        status: 'trial',
        returnDate: change.schedule.returnDate,
        meetingDate: change.schedule.meetingDate,
        extraNights: change.schedule.extraNights.length,
        policySnapshotId: policy.snapshotId,
        scenarios: [
          { label: '方案 A（标准酒店）', totalFen: first.result.nodes.budget.totalFen, excessFen: first.result.nodes.budget.excessFen },
          { label: '方案 B（协议酒店）', totalFen: second.result.nodes.budget.totalFen, excessFen: second.result.nodes.budget.excessFen },
        ],
        evidenceRefs: [...refsByAnchor.values()],
      };
    },
  };

  const tools: ToolDefinition<any, any>[] = [readTool, policyTool, proposeTool];
  const allowedCapabilities: string[] = [...defaultAllowedCapabilities];

  if (port.readIssueDetail) {
    allowedCapabilities.push('receipt.issue_detail');
    const issueDetailTool: ToolDefinition<IssueDetailInput, IssueDetailResult> = {
      name: 'receipt.issue_detail',
      modelName: 'read_issue_detail',
      version: '1.0.0',
      label: '查看费用缺项明细',
      description: 'Read a single authorized expense/issue explanation by 1-based candidate index bound to the current factKey.',
      parameters: {
        type: 'object',
        required: ['index'],
        additionalProperties: false,
        properties: {
          index: { type: 'integer', minimum: 1, maximum: 100 },
        },
      },
      input: IssueDetailInputSchema,
      output: IssueDetailResultSchema,
      capability: 'receipt.issue_detail',
      effect: 'read',
      timeoutMs: 2_000,
      retryable: true,
      async execute(input, context) {
        if (!context.tripId) {
          throw new ToolCallError('TOOL_FORBIDDEN', '请先选择要核对的行程后再查看费用明细。');
        }
        return port.readIssueDetail!(input, context.signal);
      },
    };
    tools.push(issueDetailTool);
  }

  return createToolRegistry({
    version: port.readIssueDetail ? 'trip-tools-v2' : 'trip-tools-v1',
    allowedCapabilities,
    tools,
  });
}
