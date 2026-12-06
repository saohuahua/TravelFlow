import { probePi } from '@travelflow/ai-core/probe';

export default defineEventHandler((event) => {
  requireProbeSession(event);
  return probePi();
});
