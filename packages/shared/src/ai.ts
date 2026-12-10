export const aiCapabilities = ['trace.read', 'eval.read', 'eval.run', 'sandbox.read', 'sandbox.run'] as const;
export type AiCapability = typeof aiCapabilities[number];
export type AiTab = 'trace' | 'eval' | 'sandbox';
export type AiAccess = { name: string; capabilities: AiCapability[] };
