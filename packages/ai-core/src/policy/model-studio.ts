const embeddingModel = 'text-embedding-v4';
const rerankModel = 'gte-rerank-v2';
export const modelStudioIndex = { provider: 'model-studio', model: embeddingModel, dimension: 1024 };

export type StudioUsage = { stage: 'vector' | 'rerank'; totalTokens: number | null };
export type StudioCall = { stage: 'embedding' | 'reranking'; attempt: number; startAt: string; endAt?: string; firstResponseAt?: string;
  modelId: string; index: number; totalTokens?: number; status?: 'succeeded' | 'failed'; errorCode?: string };
type StudioConfig = { apiKey: string; workspace: string; onUsage?: (usage: StudioUsage) => void; onCall?: (call: StudioCall) => void };

export function createModelStudio(config: StudioConfig, deadline: AbortSignal, request = fetch) {
  const configured = Boolean(config.apiKey.trim()) && /^[a-z0-9][a-z0-9-]{0,62}$/i.test(config.workspace);
  const base = `https://${config.workspace}.cn-beijing.maas.aliyuncs.com/api/v1/services`;
  let index = 0;

  async function call(stage: StudioUsage['stage'], path: string, body: object): Promise<Record<string, unknown>> {
    if (!configured) throw new Error('MODEL_UNCONFIGURED');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (deadline.aborted) throw new Error('MODEL_TIMEOUT');
      const timeout = AbortSignal.timeout(5_000);
      const observation: StudioCall = { attempt: attempt + 1, index: ++index, startAt: new Date().toISOString(),
        stage: stage === 'vector' ? 'embedding' : 'reranking', modelId: stage === 'vector' ? embeddingModel : rerankModel };
      config.onCall?.(observation);
      const finish = (errorCode?: string, totalTokens?: number) => config.onCall?.({
        ...observation, status: errorCode ? 'failed' : 'succeeded', endAt: new Date().toISOString(), errorCode, totalTokens,
      });
      let response: Response;
      try {
        response = await request(`${base}/${path}`, { method: 'POST', redirect: 'error',
          headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.any([timeout, deadline]),
        });
      } catch {
        finish(timeout.aborted || deadline.aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNAVAILABLE');
        if (attempt === 0 && !deadline.aborted) continue;
        throw new Error(timeout.aborted || deadline.aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNAVAILABLE');
      }
      observation.firstResponseAt = new Date().toISOString();
      if (!response.ok) {
        await response.body?.cancel();
        finish(response.status === 429 ? 'MODEL_RATE_LIMIT' : 'MODEL_UNAVAILABLE');
        if (attempt === 0 && (response.status === 429 || response.status >= 500)) continue;
        throw new Error(response.status === 429 ? 'MODEL_RATE_LIMIT' : 'MODEL_UNAVAILABLE');
      }
      try {
        const payload = await response.json() as { output?: Record<string, unknown>; usage?: { total_tokens?: unknown } };
        if (payload?.output && typeof payload.output === 'object') {
          const total = payload.usage?.total_tokens;
          const measured = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 && total <= 1_000_000_000;
          config.onUsage?.({ stage, totalTokens: measured ? total : null });
          finish(undefined, measured ? total : undefined);
          return payload.output;
        }
      } catch {
        if (timeout.aborted || deadline.aborted) { finish('MODEL_TIMEOUT'); throw new Error('MODEL_TIMEOUT'); }
      }
      finish('MODEL_OUTPUT_INVALID');
      throw new Error('MODEL_OUTPUT_INVALID');
    }
    throw new Error('MODEL_UNAVAILABLE');
  }

  return {
    configured,
    async embed(texts: readonly string[]) {
      const vectors: number[][] = [];
      for (let offset = 0; offset < texts.length; offset += 10) {
        const batch = texts.slice(offset, offset + 10);
        const output = await call('vector', 'embeddings/text-embedding/text-embedding', {
          model: embeddingModel, input: { texts: batch }, parameters: { dimension: modelStudioIndex.dimension, output_type: 'dense' },
        });
        if (!Array.isArray(output.embeddings) || output.embeddings.length !== batch.length) throw new Error('MODEL_OUTPUT_INVALID');
        const ordered: number[][] = [];
        for (const row of output.embeddings as { text_index?: number; embedding?: number[] }[]) {
          const index = row?.text_index;
          const vector = row?.embedding;
          if (index === undefined || !Number.isInteger(index) || index < 0 || index >= batch.length || ordered[index]
            || !Array.isArray(vector) || vector.length !== modelStudioIndex.dimension || !vector.every(Number.isFinite)) {
            throw new Error('MODEL_OUTPUT_INVALID');
          }
          ordered[index] = vector;
        }
        vectors.push(...ordered);
      }
      return vectors;
    },
    async rerank(query: string, documents: readonly string[]) {
      const output = await call('rerank', 'rerank/text-rerank/text-rerank', {
        model: rerankModel, input: { query, documents }, parameters: { return_documents: false, top_n: documents.length },
      });
      if (!Array.isArray(output.results)) throw new Error('MODEL_OUTPUT_INVALID');
      return (output.results as { index: number }[]).map((row) => row?.index);
    },
  };
}
