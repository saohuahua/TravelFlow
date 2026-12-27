export type ToolEffect = 'read' | 'draft';

export interface SchemaValidator<T = unknown> {
  parse(value: unknown): T;
  safeParse?: (value: unknown) => { success: true; data: T } | { success: false; error?: unknown };
}

export interface ToolContext {
  tenantId: string;
  actorId: string;
  capabilities: readonly string[];
  runId: string;
  sessionId: string;
  branchId: string;
  revision: number;
  signal: AbortSignal;
  tripId?: string;
  factKey?: string;
  getCurrentRevision?: () => number | Promise<number>;
  getCurrentFactKey?: () => string | Promise<string>;
}

export interface ToolDefinition<I = unknown, O = unknown> {
  name: string;
  modelName?: string;
  version: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  prepareArguments?: (raw: unknown) => unknown;
  input: SchemaValidator<I>;
  output: SchemaValidator<O>;
  capability: string;
  effect: ToolEffect;
  timeoutMs: number;
  retryable?: boolean;
  execute(input: I, context: ToolContext): Promise<O>;
}

export interface ModelToolDescriptor {
  name: string;
  modelName: string;
  version: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  capability: string;
  effect: ToolEffect;
}

export class ToolRegistryError extends Error {
  readonly code: 'TOOL_DUPLICATE' | 'TOOL_SCHEMA_INVALID' | 'TOOL_CAPABILITY_UNKNOWN' | 'TOOL_EFFECT_INVALID' | 'TOOL_CONFIG_INVALID';

  constructor(code: 'TOOL_DUPLICATE' | 'TOOL_SCHEMA_INVALID' | 'TOOL_CAPABILITY_UNKNOWN' | 'TOOL_EFFECT_INVALID' | 'TOOL_CONFIG_INVALID', message: string) {
    super(message);
    this.code = code;
    this.name = 'ToolRegistryError';
  }
}

export const defaultAllowedCapabilities = [
  'trip.read',
  'policy.search',
  'trip.propose_change',
] as const;

const modelNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

function validateDefinition(def: ToolDefinition<any, any>, allowedCapabilities: ReadonlySet<string>) {
  if (!def.name?.trim() || !def.version?.trim() || !def.label?.trim() || !def.description?.trim()) {
    throw new ToolRegistryError('TOOL_CONFIG_INVALID', `Tool "${def.name || '<unnamed>'}" is missing required metadata`);
  }
  const modelName = (def.modelName ?? def.name.replaceAll('.', '_')).trim();
  if (!modelNamePattern.test(modelName)) {
    throw new ToolRegistryError('TOOL_CONFIG_INVALID', `Tool "${def.name}" has invalid modelName "${modelName}"`);
  }
  if (!def.input || typeof def.input.parse !== 'function' || !def.output || typeof def.output.parse !== 'function') {
    throw new ToolRegistryError('TOOL_SCHEMA_INVALID', `Tool "${def.name}" must declare input and output schemas`);
  }
  if (!def.parameters || typeof def.parameters !== 'object' || def.parameters.type !== 'object') {
    throw new ToolRegistryError('TOOL_SCHEMA_INVALID', `Tool "${def.name}" must declare an object JSON schema`);
  }
  if (!def.capability || !allowedCapabilities.has(def.capability)) {
    throw new ToolRegistryError('TOOL_CAPABILITY_UNKNOWN', `Tool "${def.name}" declares unknown capability "${def.capability}"`);
  }
  if (def.effect !== 'read' && def.effect !== 'draft') {
    throw new ToolRegistryError('TOOL_EFFECT_INVALID', `Tool "${def.name}" must declare effect as "read" or "draft"`);
  }
  if (!Number.isInteger(def.timeoutMs) || def.timeoutMs <= 0 || def.timeoutMs > 60_000) {
    throw new ToolRegistryError('TOOL_CONFIG_INVALID', `Tool "${def.name}" must declare bounded timeoutMs`);
  }
  if (typeof def.execute !== 'function') {
    throw new ToolRegistryError('TOOL_CONFIG_INVALID', `Tool "${def.name}" must provide an execute handler`);
  }
  return { ...def, modelName } as ToolDefinition<any, any> & { modelName: string };
}

export interface ToolRegistry {
  readonly version: string;
  list(): readonly (ToolDefinition<any, any> & { modelName: string })[];
  get(nameOrModelName: string): (ToolDefinition<any, any> & { modelName: string }) | undefined;
  resolveModelWhitelist(capabilities: readonly string[], allowNames?: readonly string[]): readonly ModelToolDescriptor[];
}

export function createToolRegistry(options: {
  version?: string;
  allowedCapabilities?: readonly string[];
  tools: readonly ToolDefinition<any, any>[];
}): ToolRegistry {
  const version = options.version?.trim() || 'tools-v1';
  const allowedCapabilities = new Set(options.allowedCapabilities ?? defaultAllowedCapabilities);
  const byName = new Map<string, ToolDefinition<any, any> & { modelName: string }>();
  const byModelName = new Map<string, ToolDefinition<any, any> & { modelName: string }>();

  for (const raw of options.tools) {
    const normalized = validateDefinition(raw, allowedCapabilities);
    if (byName.has(normalized.name) || byModelName.has(normalized.modelName)) {
      throw new ToolRegistryError('TOOL_DUPLICATE', `Duplicate tool registration: "${normalized.name}" (${normalized.modelName})`);
    }
    const frozen = Object.freeze({ ...normalized });
    byName.set(normalized.name, frozen);
    byModelName.set(normalized.modelName, frozen);
  }

  const all = Object.freeze([...byName.values()]);
  return Object.freeze({
    version,
    list: () => all,
    get: (nameOrModelName: string) => byName.get(nameOrModelName) ?? byModelName.get(nameOrModelName),
    resolveModelWhitelist(capabilities: readonly string[], allowNames?: readonly string[]) {
      const capSet = new Set(capabilities);
      const nameFilter = allowNames ? new Set(allowNames) : undefined;
      return Object.freeze(
        all
          .filter((tool) => capSet.has(tool.capability) && (!nameFilter || nameFilter.has(tool.name) || nameFilter.has(tool.modelName)))
          .map(({ name, modelName, version: toolVersion, label, description, parameters, capability, effect }) =>
            Object.freeze({ name, modelName, version: toolVersion, label, description, parameters, capability, effect })),
      );
    },
  });
}
