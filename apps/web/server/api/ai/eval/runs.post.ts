import { EvalStartSchema } from '@travelflow/shared/eval';
import { aiApi } from '../../../lib/ai-access';
import { listEvalRuns, startEvalRun } from '../../../lib/ai-eval';
import { idempotencyKey, input } from '../../../lib/demo-http';

export default aiApi('eval.run', async (event, db, scope) => {
  const body = await input(event, EvalStartSchema);
  const key = idempotencyKey(event);
  const config = useRuntimeConfig(event);
  const liveEnv: Record<string, string> = {
    NUXT_TRIP_API_KEY: String(config.tripApiKey ?? ''),
    NUXT_TRIP_MODEL: String(config.tripModel ?? 'deepseek-flash'),
    NUXT_TRIP_BASE_URL: String(config.tripBaseUrl ?? ''),
    NUXT_TRIP_PROVIDER: String(config.tripProvider ?? 'deepseek'),
    NUXT_POLICY_API_KEY: String(config.policyApiKey ?? ''),
    NUXT_POLICY_WORKSPACE: String(config.policyWorkspace ?? ''),
  };
  const result = startEvalRun(db, scope, body, key, liveEnv);
  setResponseStatus(event, result.created ? 201 : 200);
  return { run: result.run, dataset: listEvalRuns(db, scope).dataset };
});
