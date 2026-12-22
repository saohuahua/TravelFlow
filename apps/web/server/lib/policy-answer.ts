import type { DatabaseSync } from 'node:sqlite';
import type { Identity, PolicyRule, RetrievalUsage } from '@travelflow/shared/protocol';
import type { PolicySnapshot, PolicySource } from '@travelflow/shared/policy';
import { applicableVersion, decideStay, type Decision, type RuleContext } from '@travelflow/ai-core/policy/rules';
import { createModelStudio, modelStudioIndex, type StudioCall, type StudioUsage } from '@travelflow/ai-core/policy/model-studio';
import { hashEmbedding, planQuestion, retrievePolicy, topicQuery, type Chunk, type RetrievalPort,
  type RetrievalStage } from '@travelflow/ai-core/policy/retrieval';
import { createPolicyResolver, mockIndex, policyChunks, policyScope, readIndexVectors, saveIndexVectors, searchPolicyText } from './policy-store';

type Config = { live: boolean; apiKey: string; workspace: string; onCall?: (call: StudioCall) => void };
type Coverage = 'supported' | 'partial' | 'conflicted' | 'unsupported';
const units: Record<PolicyRule['unit'], string> = { night: '晚', day: '日', trip: '次行程', segment: '段', item: '笔' };
const fields: Partial<Record<keyof RuleContext, string>> = { cityTier: '出差城市或城市等级', level: '职级', subcategory: '费用子类' };

function ruleText(rule: PolicyRule, label: string) {
  switch (rule.effect.kind) {
    case 'capFen': return `${label}限额为 ¥${rule.effect.amountFen / 100}/${units[rule.unit]}。`;
    case 'allow': return `${label}符合此条制度的选择范围。`;
    case 'deny': return `${label}不符合此条制度的适用要求。`;
    case 'requiresApproval': return `${label}须取得制度规定的审批。`;
  }
}

function port(db: DatabaseSync, scope: ReturnType<typeof policyScope>, snapshot: PolicySnapshot | null,
  config: Config, providerQuery: string, signal: AbortSignal, onUsage: (usage: StudioUsage) => void): RetrievalPort {
  const studio = createModelStudio({ ...config, onUsage }, signal);
  const revision = snapshot?.indexRevision ?? 'none';
  const documentText = (chunk: Chunk) => `${chunk.keywords.join(' ')} ${chunk.title} ${chunk.text}`;
  return {
    lexical: (query, allowed) => searchPolicyText(db, scope, query, allowed),
    async vectors(_query, chunks) {
      if (!config.live) {
        const stored = readIndexVectors(db, scope, revision, mockIndex, chunks);
        if (stored.some((vector) => !vector)) throw new Error('MODEL_OUTPUT_INVALID');
        return { query: hashEmbedding(providerQuery, mockIndex.dimension), documents: stored as number[][] };
      }
      const index = { ...modelStudioIndex };
      const existing = readIndexVectors(db, scope, revision, index, chunks);
      const missing = chunks.filter((_, position) => !existing[position]);
      const [query, ...created] = await studio.embed([providerQuery, ...missing.map(documentText)]);
      if (!query || created.length !== missing.length) throw new Error('MODEL_OUTPUT_INVALID');
      if (missing.length) saveIndexVectors(db, scope, revision, index, missing, created);
      let next = 0;
      return { query, documents: existing.map((vector) => vector ?? created[next++]!) };
    },
    async rerank(_query, chunks) {
      if (config.live) return studio.rerank(providerQuery, chunks.map(documentText));
      return chunks.map((chunk, index) => ({ index, score: chunk.keywords.filter((keyword) => providerQuery.includes(keyword)).length }))
        .sort((a, b) => b.score - a.score || a.index - b.index).map(({ index }) => index);
    },
  };
}

export async function answerPolicy(db: DatabaseSync, identity: Pick<Identity, 'tenantId' | 'department' | 'level'>,
  question: string, snapshotId: string | undefined, config: Config, signal: AbortSignal, trace: (stage: RetrievalStage) => void) {
  const scope = policyScope(identity);
  const plan = planQuestion(question);
  const model = createPolicyResolver(db, scope, snapshotId);
  const usage = new Map<string, RetrievalUsage>();
  const recordUsage = ({ stage, totalTokens }: StudioUsage) => {
    const entry = usage.get(stage) ?? { provider: 'model-studio', totalTokens: 0, measuredRequests: 0, unmeasuredRequests: 0 };
    if (totalTokens === null) entry.unmeasuredRequests++;
    else { entry.totalTokens += totalTokens; entry.measuredRequests++; }
    usage.set(stage, entry);
  };
  const reportStage = (stage: RetrievalStage) => {
    const measured = usage.get(stage.stage);
    usage.delete(stage.stage);
    trace(measured?.measuredRequests ? { ...stage, usage: measured } : stage);
  };
  const refs = new Map<string, PolicySource>();
  const lines: string[] = [];
  const missing = new Map<string, string>();
  let confirmed = 0;
  let conflicts = 0;
  let gaps = 0;
  let degraded = false;
  let retrievalSource: 'rule' | 'live' | 'mock' | 'local' = 'rule';
  const addSource = (source: PolicySource) => { if (!refs.has(source.anchorId)) refs.set(source.anchorId, source); };
  const addRuleSource = (rule: PolicyRule, date: string) => {
    const version = model.versions.find(({ versionId }) => versionId === rule.versionId);
    addSource({ versionId: rule.versionId, anchorId: rule.anchorId, applicableOn: date,
      title: version?.title, versionLabel: version?.versionLabel });
  };
  const recordDecision = (decision: Decision, date: string, label: string) => {
    if (decision.kind === 'matched') {
      for (const rule of decision.rules) {
        confirmed++;
        addRuleSource(rule, date);
        lines.push(`${date} 适用的${ruleText(rule, label)}`);
      }
    } else if (decision.kind === 'conflicted') {
      conflicts++;
      for (const rule of decision.competing) addRuleSource(rule, date);
      lines.push(`${date} 的${label}有同优先级的冲突条款，需人工核对。`);
    } else if (decision.kind === 'needs_information') {
      for (const key of decision.missing) missing.set(key, fields[key] ?? key);
    } else { gaps++; lines.push(`未找到 ${date} 适用的${label}条款。`); }
  };

  if (plan.invalidDate) missing.set('serviceDate', '正确的服务日期');
  if (!plan.invalidDate) {
    for (const { category, subcategory, label } of plan.categories) {
      const context = { category, subcategory, serviceDate: plan.date, departmentId: scope.departmentId,
        level: plan.ambiguousLevel ? undefined : (plan.level ?? identity.level), cityTier: plan.cityTier };
      if (category === 'hotel' && plan.stay) {
        const { nights } = decideStay(model.versions, model.rules, scope, context, plan.stay.checkIn, plan.stay.checkOut);
        for (const { decision, date } of nights) recordDecision(decision, date, label);
      } else { recordDecision(model.decide(context), plan.date, label); }
    }

    const versions = model.versions.filter((version) => applicableVersion(version, scope, plan.date));
    if (plan.topics.length) {
      const chunks = policyChunks(db, scope, versions, plan.date);
      const result = await retrievePolicy(question, plan.topics, chunks,
        port(db, scope, model.snapshot, config, topicQuery(plan.topics), signal, recordUsage), reportStage);
      for (const chunk of result.supported) { confirmed++; addSource(chunk.source); lines.push(chunk.text); }
      gaps += result.missing.length;
      if (result.missing.length) lines.push('其余问题未找到能支持结论的制度条款。');
      degraded = result.degraded;
      retrievalSource = degraded ? 'local' : config.live ? 'live' : 'mock';
    } else {
      trace({ stage: 'filter', count: versions.length });
      trace({ stage: 'coverage', count: confirmed, candidates: [...refs.values()] });
    }
  }

  if (missing.size) lines.push(`请补充${[...missing.values()].join('、')}。`);
  if (plan.truncated) { gaps++; lines.push('本次最多核对三项，其余问题可以另发一条。'); }
  if (!lines.length) lines.push('现有制度没有支持这个问题的条款，暂时无法给出结论。');
  if (degraded) lines.push(config.live ? '实时检索降级，以上内容仅引用已核验的本地制度。' : '部分检索步骤不可用，以上内容仅引用已核验的制度。');
  const level: Coverage = conflicts ? 'conflicted' : confirmed ? (gaps || missing.size ? 'partial' : 'supported') : 'unsupported';
  return { text: lines.join('\n\n'), level, refs: [...refs.values()], missing: [...missing.keys()], snapshotId: model.snapshot?.id, retrievalSource };
}
