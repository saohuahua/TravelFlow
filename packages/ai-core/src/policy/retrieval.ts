import type { PolicyCategory, PolicySource } from '@travelflow/shared/policy';

const topicTerms: Record<string, readonly string[]> = {
  flight: ['机票', '飞机', '经济舱'], rail: ['高铁', '火车', '二等座'], taxi: ['打车', '出租车', '市内交通'],
  meal: ['餐补', '餐费', '伙食补助'], entertainment: ['招待', '宴请'], filing: ['报销流程', '提交报销', '待补件', '补交'],
  invoice: ['发票', '凭证', '行程单', '支付记录'], reschedule: ['改签', '退票', '延期'], safety: ['安全', '应急', '紧急'],
  budget: ['超预算', '变更申请', '预算审批'], booking: ['预订', '订票', '事前审批'], advance: ['预借', '借款', '核销'],
  lodging: ['入住', '退房', '住宿材料'], exchange: ['外币', '汇率', '跨币种'], archive: ['归档', '留档', '保留资料'],
};
const tier1 = ['深圳', '上海', '北京', '广州'];
const tier2 = ['杭州', '南京', '成都', '武汉', '长沙', '西安', '苏州', '重庆', '天津'];
const tokenizer = new Intl.Segmenter('zh-CN', { granularity: 'word' });

export function businessDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-');
}

export interface PolicyQuestion {
  date: string;
  invalidDate: boolean;
  stay?: { checkIn: string; checkOut: string };
  level?: string;
  ambiguousLevel: boolean;
  cityTier?: number;
  categories: { category: PolicyCategory; subcategory?: string; label: string }[];
  topics: string[];
  truncated: boolean;
}

export function planQuestion(question: string, today = businessDate()): PolicyQuestion {
  const dates = [...question.matchAll(/(20\d{2})[-年](\d{1,2})[-月](\d{1,2})(?:日)?/g)];
  const explicit = dates.map((part) => `${part[1]}-${part[2]!.padStart(2, '0')}-${part[3]!.padStart(2, '0')}`);
  const relative = /昨天|昨日/.test(question) ? -1 : /明天/.test(question) ? 1 : 0;
  const date = explicit[0] ?? new Date(Date.parse(`${today}T00:00:00Z`) + relative * 86_400_000).toISOString().slice(0, 10);
  const valid = (value: string) => {
    const day = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
  };
  const checkOut = explicit[1];
  const stay = dates.length === 2 && /住宿|酒店/.test(question) && /入住|退房|离店|跨夜|住到|住至/.test(question)
    && checkOut && valid(date) && valid(checkOut) && Date.parse(checkOut) > Date.parse(date)
    && Date.parse(checkOut) - Date.parse(date) <= 366 * 86_400_000 ? { checkIn: date, checkOut } : undefined;
  const invalidDate = (dates.length > 1 && !stay) || (!dates.length && /去年|明年|下月|下个月|上个月/.test(question)) || !valid(date);
  const cities = [
    tier1.some((city) => question.includes(city)) || /一线/.test(question) ? 1 : undefined,
    tier2.some((city) => question.includes(city)) || /二线/.test(question) ? 2 : undefined,
  ].filter((tier) => tier !== undefined);
  const cityTier = cities.length === 1 ? cities[0] : undefined;
  const levels = new Set([...question.matchAll(/P(?:[1-9]|1[0-2])(?!\d)/gi)].map(([level]) => level.toUpperCase()));
  const level = levels.size === 1 ? [...levels][0] : undefined;
  const categories: PolicyQuestion['categories'] = [];
  const topics = Object.entries(topicTerms).filter(([, terms]) => terms.some((term) => question.includes(term))).map(([topic]) => topic);
  const cost = /限额|上限|多少|标准|报销额度|一晚/.test(question);
  if (/住宿|酒店/.test(question) && cost && (stay || !topics.includes('lodging'))) categories.push({ category: 'hotel', label: '住宿' });
  if (topics.includes('taxi') && cost) categories.push({ category: 'taxi', label: '打车' });
  if (topics.includes('meal') && cost) categories.push({ category: 'meal', subcategory: 'meal', label: '餐补' });
  if (topics.includes('entertainment') && /批准|审批|标准/.test(question)) categories.push({ category: 'meal', subcategory: 'entertainment', label: '招待' });
  if (topics.includes('flight') && question.includes('经济舱')) categories.push({ category: 'flight', subcategory: 'economy', label: '经济舱' });
  if (topics.includes('rail') && question.includes('二等座')) categories.push({ category: 'rail', subcategory: 'second', label: '二等座' });
  const structuredTopics = new Set<string>(categories.map(({ category, subcategory }) => subcategory === 'entertainment' ? 'entertainment' : category));
  const remaining = topics.filter((topic) => !structuredTopics.has(topic) && !(stay && topic === 'lodging' && structuredTopics.has('hotel')));
  return { date, invalidDate, stay, level, ambiguousLevel: levels.size > 1, cityTier, categories: categories.slice(0, 3), topics: remaining.slice(0, Math.max(0, 3 - categories.length)),
    truncated: categories.length + remaining.length > 3 };
}

export function indexTokens(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase();
  const terms = new Set([...tokenizer.segment(normalized)].filter(({ isWordLike, segment }) =>
    isWordLike && /^[\p{L}\p{N}]{1,32}$/u.test(segment)).map(({ segment }) => segment));
  for (const match of normalized.matchAll(/\p{Script=Han}{2,}/gu)) {
    const chars = Array.from(match[0]);
    for (let i = 1; i < chars.length; i++) terms.add(chars[i - 1]! + chars[i]!);
  }
  return [...terms];
}

export function topicQuery(topics: readonly string[]) {
  return topics.flatMap((topic) => topicTerms[topic] ?? []).join(' ');
}

export function hashEmbedding(text: string, dimension = 64) {
  const vector = Array<number>(dimension).fill(0);
  for (const term of indexTokens(text)) {
    let hash = 2166136261;
    for (const char of term) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
    const bucket = (hash >>> 0) % dimension;
    vector[bucket] = (vector[bucket] ?? 0) + 1;
  }
  return vector;
}

export function cosine(left: number[], right: number[]) {
  if (left.length !== right.length || !left.length) return 0;
  const scale = Math.hypot(...left) * Math.hypot(...right);
  if (!Number.isFinite(scale) || scale === 0) return 0;
  return left.reduce((sum, value, index) => sum + value * right[index]!, 0) / scale;
}

export interface Chunk { source: PolicySource; title: string; text: string; topics: string[]; keywords: string[] }
type Stage = 'filter' | 'lexical' | 'vector' | 'fusion' | 'rerank' | 'coverage' | 'retry';
export interface RetrievalStage { usage?: import('@travelflow/shared/protocol').RetrievalUsage; stage: Stage; count: number; candidates?: PolicySource[]; errorCode?: string; startedAt?: string }
export interface RetrievalPort {
  lexical(query: string, allowed: readonly Chunk[]): Chunk[];
  vectors(query: string, chunks: readonly Chunk[]): Promise<{ query: number[]; documents: number[][] }>;
  rerank(query: string, chunks: readonly Chunk[]): Promise<number[]>;
}

export function fuse(lists: readonly Chunk[][]) {
  const scores = new Map<string, { chunk: Chunk; score: number }>();
  for (const list of lists) {
    const seen = new Set<string>();
    for (const [index, chunk] of list.entries()) {
      const key = chunk.source.anchorId;
      if (seen.has(key)) continue;
      seen.add(key);
      const previous = scores.get(key)?.score ?? 0;
      scores.set(key, { chunk, score: previous + 1 / (60 + index + 1) });
    }
  }
  return [...scores.values()].sort((a, b) => b.score - a.score || a.chunk.source.anchorId.localeCompare(b.chunk.source.anchorId))
    .map(({ chunk }) => chunk);
}

export async function retrievePolicy(query: string, topics: readonly string[], allowed: readonly Chunk[], port: RetrievalPort,
  onStage?: (stage: RetrievalStage) => void) {
  const stages: RetrievalStage[] = [];
  let startedAt = new Date().toISOString();
  const report = (stage: RetrievalStage) => {
    const timed = { ...stage, startedAt };
    stages.push(timed);
    onStage?.(timed);
    startedAt = new Date().toISOString();
  };
  const authoritative = new Map(allowed.map((chunk) => [chunk.source.anchorId, chunk]));
  const record = (stage: Stage, chunks: readonly Chunk[]) => report({ stage, count: chunks.length, candidates: chunks.slice(0, 20).map(({ source }) => source) });
  record('filter', allowed);
  const lexical = port.lexical(query, allowed).flatMap(({ source }) => {
    const allowedChunk = authoritative.get(source.anchorId);
    return allowedChunk ? [allowedChunk] : [];
  }).slice(0, 20);
  record('lexical', lexical);
  let semantic: Chunk[] = [];
  let degraded = false;
  if (allowed.length && query) {
    try {
      const vectors = await port.vectors(query, allowed);
      if (vectors.documents.length !== allowed.length || !vectors.query.length || vectors.documents.some((vector) => vector.length !== vectors.query.length)) {
        throw new Error('MODEL_OUTPUT_INVALID');
      }
      semantic = allowed.map((chunk, index) => ({ chunk, score: cosine(vectors.query, vectors.documents[index]!) }))
        .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 20).map(({ chunk }) => chunk);
      record('vector', semantic);
    } catch (cause) { degraded = true; report({ stage: 'vector', count: 0, errorCode: retrievalError(cause) }); }
  }
  const fused = fuse([lexical, semantic]).slice(0, 20);
  record('fusion', fused);
  let ranked = fused;
  if (fused.length) {
    try {
      const ranking = await port.rerank(query, fused);
      if (ranking.length !== fused.length || new Set(ranking).size !== ranking.length
        || ranking.some((index) => !Number.isInteger(index) || index < 0 || index >= fused.length)) throw new Error('MODEL_OUTPUT_INVALID');
      ranked = ranking.map((index) => fused[index]!);
      record('rerank', ranked);
    } catch (cause) { degraded = true; report({ stage: 'rerank', count: 0, errorCode: retrievalError(cause) }); }
  }

  const evidence = new Map<string, Chunk>();
  const support = (candidates: readonly Chunk[]) => {
    for (const topic of topics) {
      const supported = candidates.find((chunk) => chunk.topics.includes(topic));
      if (supported && !evidence.has(topic)) evidence.set(topic, supported);
    }
  };
  support(ranked.slice(0, 5));
  if (evidence.size < topics.length && allowed.length) {
    const missing = topics.filter((topic) => !evidence.has(topic));
    const extra = allowed.filter((chunk) => missing.some((topic) => chunk.topics.includes(topic)
      && (topicTerms[topic] ?? []).some((term) => chunk.keywords.includes(term)))).slice(0, 5);
    record('retry', extra);
    support(extra);
  }
  const supported = [...new Set(evidence.values())];
  record('coverage', supported);
  return { supported, missing: topics.filter((topic) => !evidence.has(topic)), degraded, stages };
}

function retrievalError(cause: unknown) {
  const codes = ['MODEL_UNCONFIGURED', 'MODEL_TIMEOUT', 'MODEL_RATE_LIMIT', 'MODEL_UNAVAILABLE', 'MODEL_OUTPUT_INVALID'];
  return cause instanceof Error && codes.includes(cause.message) ? cause.message : 'MODEL_UNAVAILABLE';
}
