import type { DatabaseSync } from 'node:sqlite';
import type { Identity, PolicyRule } from '@travelflow/shared/protocol';
import type { EmployeeAllowanceItem, EmployeeAllowances, PolicyDocument, PolicyMatrixCell, PolicyMatrixRow, PolicyMatrixView,
  PolicySimulationInput, PolicySimulationNight, PolicySimulationResult, PolicySnapshot, PolicySource, PolicyVersion } from '@travelflow/shared/policy';
import { buildPolicySnapshot, decidePolicy, decideStay, policyHash, type PolicyScope, type RuleContext, type ScopedVersion } from '@travelflow/ai-core/policy/rules';
import { businessDate, hashEmbedding, indexTokens, type Chunk } from '@travelflow/ai-core/policy/retrieval';
import { policyTenant, seedPolicies, type SeedSection } from './policy-seed';
import { transaction } from './sqlite';
import { fail } from './demo-http';

const indexRevision = 'zh-words-bigrams-v1';
export const mockIndex = { provider: 'fixture', model: 'hash-v1', dimension: 64 };
export type VectorIndex = typeof mockIndex;

const columns = `tenant_id AS tenantId, version_id AS versionId, family_id AS familyId, title, version_label AS versionLabel,
  published_at AS publishedAt, effective_from AS effectiveFrom, effective_to AS effectiveTo, department_id AS departmentId`;
const bind = (values: readonly unknown[]) => values.map(() => '?').join(', ');

export function policyScope(identity: Pick<Identity, 'tenantId' | 'department'>): PolicyScope {
  return { tenantId: identity.tenantId, departmentId: identity.department === '企业解决方案部' ? 'solutions' : 'other' };
}

export function installPolicySeed(db: DatabaseSync) {
  transaction(db, () => {
    const documents = seedPolicies.map(({ version, sections, markdown, rules }) => ({
      versionId: version.versionId, contentHash: policyHash({ version, sections, markdown, rules }),
    }));
    const snapshot = buildPolicySnapshot(documents, seedPolicies.flatMap(({ rules }) => rules), indexRevision);
    const addVersion = db.prepare(`INSERT INTO policy_versions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, version_id) DO NOTHING`);
    const getHash = db.prepare('SELECT source_hash FROM policy_versions WHERE tenant_id = ? AND version_id = ?');
    const addSection = db.prepare('INSERT INTO policy_sections VALUES (?, ?, ?, ?, ?)');
    const addRule = db.prepare(`INSERT INTO policy_rules VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, rule_id) DO NOTHING`);
    const addFts = db.prepare('INSERT INTO policy_fts VALUES (?, ?, ?, ?)');
    const addVector = db.prepare(`INSERT INTO policy_vectors VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`);
    for (const [index, { version, markdown, sections, rules }] of seedPolicies.entries()) {
      const { versionId, familyId, title, versionLabel, publishedAt, effectiveFrom, effectiveTo, departmentId } = version;
      const hash = documents[index]!.contentHash;
      const added = addVersion.run(policyTenant, versionId, familyId, title, versionLabel, publishedAt, effectiveFrom,
        effectiveTo, departmentId, markdown, hash).changes === 1;
      if (!added && getHash.get(policyTenant, versionId)?.source_hash !== hash) {
        throw new Error(`Policy source ${versionId} changed without a new version`);
      }
      for (const [ordinal, section] of sections.entries()) {
        const source = `${section.keywords.join(' ')} ${section.title} ${section.text}`;
        if (added) {
          addSection.run(policyTenant, versionId, section.anchorId, ordinal, JSON.stringify(section));
          addFts.run(policyTenant, versionId, section.anchorId, indexTokens(source).join(' '));
        }
        addVector.run(policyTenant, snapshot.indexRevision, mockIndex.provider, mockIndex.model, mockIndex.dimension,
          versionId, section.anchorId, JSON.stringify(hashEmbedding(source, mockIndex.dimension)));
      }
      for (const rule of rules) addRule.run(policyTenant, versionId, rule.anchorId, rule.id, JSON.stringify(rule));
    }
    db.prepare(`INSERT INTO policy_snapshots VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(policyTenant, snapshot.id, JSON.stringify(snapshot));
  });
}

export function policySnapshot(db: DatabaseSync, scope: PolicyScope, id?: string) {
  const row = id ? db.prepare('SELECT snapshot_json FROM policy_snapshots WHERE tenant_id = ? AND snapshot_id = ?').get(scope.tenantId, id)
    : db.prepare('SELECT snapshot_json FROM policy_snapshots WHERE tenant_id = ? ORDER BY rowid DESC LIMIT 1').get(scope.tenantId);
  if (id && !row) fail(404, 'POLICY_SNAPSHOT_NOT_FOUND', '未找到制度快照');
  return row ? JSON.parse(String(row.snapshot_json)) as PolicySnapshot : null;
}

function visibleVersions(db: DatabaseSync, scope: PolicyScope) {
  return db.prepare(`SELECT ${columns} FROM policy_versions WHERE tenant_id = ? AND (department_id IS NULL OR department_id = ?)
    ORDER BY family_id, effective_from DESC, version_id DESC`).all(scope.tenantId, scope.departmentId) as unknown as ScopedVersion[];
}

function publicVersion({ familyId, versionId, title, versionLabel, publishedAt, effectiveFrom, effectiveTo, departmentId }: ScopedVersion): PolicyVersion {
  return { familyId, versionId, title, versionLabel, publishedAt, effectiveFrom, effectiveTo, departmentScoped: Boolean(departmentId) };
}

export function listPolicyVersions(db: DatabaseSync, scope: PolicyScope) {
  return visibleVersions(db, scope).map(publicVersion);
}

export function readPolicyDocument(db: DatabaseSync, scope: PolicyScope, versionId: string): PolicyDocument {
  const version = visibleVersions(db, scope).find((item) => item.versionId === versionId);
  if (!version) fail(404, 'POLICY_NOT_FOUND', '未找到该制度版本');
  const markdown = db.prepare('SELECT markdown FROM policy_versions WHERE tenant_id = ? AND version_id = ?').get(scope.tenantId, versionId)?.markdown;
  const sections = db.prepare('SELECT section_json FROM policy_sections WHERE tenant_id = ? AND version_id = ? ORDER BY ordinal')
    .all(scope.tenantId, versionId).map((row) => {
      const { anchorId, title, text, cell } = JSON.parse(String(row.section_json)) as SeedSection;
      return { anchorId, title, text, ...(cell ? { cell } : {}) };
    });
  return { ...publicVersion(version), markdown: String(markdown), sections };
}

export function policyReadModel(db: DatabaseSync, scope: PolicyScope, id?: string) {
  const snapshot = policySnapshot(db, scope, id);
  const versions = visibleVersions(db, scope).filter(({ versionId }) => snapshot?.docVersionIds.includes(versionId));
  const ids = versions.map(({ versionId }) => versionId);
  const rules = !ids.length ? [] : db.prepare(`SELECT rule_json FROM policy_rules WHERE tenant_id = ? AND version_id IN (${bind(ids)})`)
    .all(scope.tenantId, ...ids).map((row) => JSON.parse(String(row.rule_json)) as PolicyRule);
  return { snapshot, versions, rules };
}

export function createPolicyResolver(db: DatabaseSync, scope: PolicyScope, snapshotId?: string) {
  const model = policyReadModel(db, scope, snapshotId);
  return { ...model, decide: (input: RuleContext) => decidePolicy(model.versions, model.rules, scope, input) };
}

const unitLabels: Record<PolicyRule['unit'], string> = { night: '晚', day: '日', trip: '次', segment: '程', item: '笔' };

function formatRuleLimit(rule: PolicyRule) {
  switch (rule.effect.kind) {
    case 'capFen': return `¥${rule.effect.amountFen / 100}/${unitLabels[rule.unit]}`;
    case 'allow': return rule.category === 'flight' ? '经济舱' : rule.category === 'rail' ? '二等座' : '允许';
    case 'deny': return '不允许';
    case 'requiresApproval': return '需财务审批';
  }
}

export function resolveEmployeeAllowances(db: DatabaseSync, identity: Pick<Identity, 'tenantId' | 'department' | 'level'>,
  effectiveDate = businessDate()): EmployeeAllowances {
  const scope = policyScope(identity);
  const resolver = createPolicyResolver(db, scope);
  const queries: { id: string; label: string; context: RuleContext }[] = [
    { id: 'hotel-tier1', label: '一线城市住宿', context: { category: 'hotel', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level, cityTier: 1 } },
    { id: 'hotel-tier2', label: '二线城市住宿', context: { category: 'hotel', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level, cityTier: 2 } },
    { id: 'flight-economy', label: '机票乘坐标准', context: { category: 'flight', subcategory: 'economy', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level } },
    { id: 'rail-second', label: '铁路出行标准', context: { category: 'rail', subcategory: 'second', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level } },
    { id: 'taxi-cap', label: '市内打车', context: { category: 'taxi', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level } },
    { id: 'meal-cap', label: '差旅餐补', context: { category: 'meal', subcategory: 'meal', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level } },
    { id: 'entertainment', label: '差旅招待', context: { category: 'meal', subcategory: 'entertainment', serviceDate: effectiveDate, departmentId: scope.departmentId, level: identity.level } },
  ];
  const items: EmployeeAllowanceItem[] = [];
  for (const query of queries) {
    const decided = resolver.decide(query.context);
    if (decided.kind !== 'matched') continue;
    const rule = decided.rules[0];
    const version = rule ? resolver.versions.find(({ versionId }) => versionId === rule.versionId) : undefined;
    if (!rule || !version) continue;
    items.push({
      id: query.id,
      category: rule.category,
      label: query.label,
      limitText: formatRuleLimit(rule),
      ...(rule.effect.kind === 'capFen' ? { amountFen: rule.effect.amountFen } : {}),
      basis: `${version.title} ${version.versionLabel}`,
      departmentSpecific: Boolean(version.departmentId),
      source: {
        versionId: version.versionId,
        anchorId: rule.anchorId,
        applicableOn: effectiveDate,
        title: version.title,
        versionLabel: version.versionLabel,
      },
    });
  }
  return {
    snapshotId: resolver.snapshot?.id ?? null,
    department: identity.department,
    level: identity.level,
    effectiveDate,
    items,
  };
}

export function resolvePolicyMatrix(db: DatabaseSync, identity: Pick<Identity, 'tenantId' | 'department' | 'level'>,
  effectiveDate = businessDate()): PolicyMatrixView {
  const scope = policyScope(identity);
  const resolver = createPolicyResolver(db, scope);
  const versionsById = new Map(resolver.versions.map((v) => [v.versionId, v]));
  const levelGroups = [
    { group: 'P3–P4', sampleLevel: 'P3' },
    { group: 'P5–P6', sampleLevel: 'P5' },
    { group: 'P7–P8', sampleLevel: 'P7' },
  ] as const;

  const evalCell = (
    id: string,
    category: PolicyRule['category'],
    levelGroup: string,
    sampleLevel: string,
    cityTier: 1 | 2 | null,
    cityLabel: string,
    subcategory?: string,
  ): PolicyMatrixCell | null => {
    const cur = resolver.decide({
      category,
      ...(subcategory ? { subcategory } : {}),
      ...(cityTier ? { cityTier } : {}),
      level: sampleLevel,
      departmentId: scope.departmentId,
      serviceDate: effectiveDate,
    });
    if (cur.kind !== 'matched' || !cur.rules[0]) return null;
    const rule = cur.rules[0];
    const ver = versionsById.get(rule.versionId);
    const v3Fen = rule.effect.kind === 'capFen' ? rule.effect.amountFen : null;
    let v2Fen: number | null = null;
    let diffFen: number | null = null;
    if (category === 'hotel' && cityTier) {
      const prev = resolver.decide({ category, cityTier, level: sampleLevel, departmentId: scope.departmentId, serviceDate: '2025-12-31' });
      if (prev.kind === 'matched' && prev.rules[0]?.effect.kind === 'capFen') {
        v2Fen = prev.rules[0].effect.amountFen;
        if (v3Fen !== null) diffFen = v3Fen - v2Fen;
      }
    }
    return {
      id,
      levelGroup,
      cityTier,
      cityLabel,
      v3Fen,
      v2Fen,
      diffFen,
      limitText: formatRuleLimit(rule),
      versionId: rule.versionId,
      anchorId: rule.anchorId,
      departmentScoped: Boolean(ver?.departmentId),
    };
  };

  const rows: PolicyMatrixRow[] = [];
  for (const [tier, cityLabel] of [[1, '一线城市'] as const, [2, '二线城市'] as const]) {
    const cells = levelGroups.flatMap(({ group, sampleLevel }) => {
      const cell = evalCell(`hotel-t${tier}-${sampleLevel}`, 'hotel', group, sampleLevel, tier, cityLabel);
      return cell ? [cell] : [];
    });
    rows.push({ id: `hotel-tier${tier}`, category: 'hotel', label: `酒店住宿 · ${cityLabel}`, unitLabel: '晚', cells });
  }

  const flatSpecs: { id: string; category: PolicyRule['category']; label: string; unitLabel: string; subcategory?: string }[] = [
    { id: 'meal-cap', category: 'meal', label: '差旅餐补标准', unitLabel: '日', subcategory: 'meal' },
    { id: 'taxi-cap', category: 'taxi', label: '市内交通打车', unitLabel: '笔' },
    { id: 'flight-class', category: 'flight', label: '民航客机舱位', unitLabel: '程', subcategory: 'economy' },
    { id: 'rail-class', category: 'rail', label: '高铁动车座席', unitLabel: '程', subcategory: 'second' },
    { id: 'entertainment-app', category: 'meal', label: '商务招待审批', unitLabel: '笔', subcategory: 'entertainment' },
  ];
  for (const spec of flatSpecs) {
    const cells = levelGroups.flatMap(({ group, sampleLevel }) => {
      const cell = evalCell(`${spec.id}-${sampleLevel}`, spec.category, group, sampleLevel, null, '全城市通用', spec.subcategory);
      return cell ? [cell] : [];
    });
    if (cells.length) rows.push({ id: spec.id, category: spec.category, label: spec.label, unitLabel: spec.unitLabel, cells });
  }

  return { snapshotId: resolver.snapshot?.id ?? null, department: identity.department, effectiveDate, rows };
}

export function simulatePolicyRule(db: DatabaseSync, identity: Pick<Identity, 'tenantId' | 'department' | 'level'>,
  input: PolicySimulationInput): PolicySimulationResult {
  const scope = policyScope(identity);
  const resolver = createPolicyResolver(db, scope);
  const versionsById = new Map(resolver.versions.map((v) => [v.versionId, v]));
  const sub = input.subcategory ?? (input.category === 'flight' ? 'economy' : input.category === 'rail' ? 'second' : input.category === 'meal' ? 'meal' : undefined);
  const toSource = (versionId: string, anchorId: string, applicableOn: string): PolicySource => {
    const v = versionsById.get(versionId);
    return { versionId, anchorId, applicableOn, title: v?.title, versionLabel: v?.versionLabel };
  };

  if (input.category === 'hotel' && input.checkOut) {
    let stay: ReturnType<typeof decideStay>;
    try {
      stay = decideStay(resolver.versions, resolver.rules, scope, {
        category: 'hotel',
        cityTier: input.cityTier ?? 1,
        level: input.level,
        departmentId: scope.departmentId,
        serviceDate: input.serviceDate,
      }, input.serviceDate, input.checkOut);
    } catch {
      fail(422, 'INVALID_STAY_DATES', '离店日期必须晚于入住日期（最多 366 晚）');
    }
    const nights: PolicySimulationNight[] = [];
    const sourceMap = new Map<string, PolicySource>();
    let totalCapFen = 0;
    let missingCap = false;
    let conflicted = false;
    for (const n of stay.nights) {
      if (n.decision.kind === 'conflicted') conflicted = true;
      const rule = n.decision.kind === 'matched' ? n.decision.rules[0] : undefined;
      if (rule && n.capFen !== null) {
        totalCapFen += n.capFen;
        if (!sourceMap.has(`${rule.versionId}:${rule.anchorId}:${n.date}`)) {
          sourceMap.set(`${rule.versionId}:${rule.anchorId}:${n.date}`, toSource(rule.versionId, rule.anchorId, n.date));
        }
      } else {
        missingCap = true;
      }
      nights.push({ date: n.date, capFen: n.capFen, versionId: rule?.versionId ?? null, anchorId: rule?.anchorId ?? null });
    }
    if (conflicted) {
      return { status: 'conflicted', capFen: null, totalCapFen: null, nightsCount: nights.length, excessFen: 0, deltaFen: 0, unitLabel: '晚',
        explanation: '存在同优先级冲突条款，须人工核对。', sources: [...sourceMap.values()], nights };
    }
    if (missingCap) {
      return { status: 'needs_information', capFen: null, totalCapFen: null, nightsCount: nights.length, excessFen: 0, deltaFen: 0, unitLabel: '晚',
        explanation: '部分日期缺少适用住宿标准或城市等级信息。', sources: [...sourceMap.values()], nights };
    }
    const excessFen = Math.max(0, input.amountFen - totalCapFen);
    const avgCap = Math.round(totalCapFen / Math.max(1, nights.length));
    return {
      status: excessFen > 0 ? 'exceeds_limit' : 'within_limit',
      capFen: avgCap,
      totalCapFen,
      nightsCount: nights.length,
      excessFen,
      deltaFen: input.amountFen - totalCapFen,
      unitLabel: `${nights.length} 晚`,
      explanation: excessFen > 0
        ? `按入离日期逐晚叠加适用制度，总限额 ¥${totalCapFen / 100}（${nights.length} 晚），超出 ¥${excessFen / 100}。`
        : `符合多日住宿差标，总限额 ¥${totalCapFen / 100}（结余 ¥${(totalCapFen - input.amountFen) / 100}）。`,
      sources: [...sourceMap.values()],
      nights,
    };
  }

  const decision = resolver.decide({
    category: input.category,
    ...(sub ? { subcategory: sub } : {}),
    ...(input.cityTier ? { cityTier: input.cityTier } : {}),
    level: input.level,
    departmentId: scope.departmentId,
    serviceDate: input.serviceDate,
  });

  if (decision.kind === 'conflicted') {
    return { status: 'conflicted', capFen: null, totalCapFen: null, nightsCount: 1, excessFen: 0, deltaFen: 0, unitLabel: '笔',
      explanation: '命中多条同优先级冲突条款，需人工核对。',
      sources: decision.competing.map((r) => toSource(r.versionId, r.anchorId, input.serviceDate)) };
  }
  if (decision.kind === 'needs_information') {
    return { status: 'needs_information', capFen: null, totalCapFen: null, nightsCount: 1, excessFen: 0, deltaFen: 0, unitLabel: '笔',
      explanation: `缺少适用规则字段：${decision.missing.join(', ')}`, sources: [] };
  }
  if (decision.kind === 'unsupported') {
    return { status: 'missing_rule', capFen: null, totalCapFen: null, nightsCount: 1, excessFen: 0, deltaFen: 0, unitLabel: '笔',
      explanation: `${input.serviceDate} 无适用标准规则，请查验日期与部门范围。`, sources: [] };
  }

  const rule = decision.rules[0]!;
  const source = toSource(rule.versionId, rule.anchorId, input.serviceDate);
  const unitLabel = unitLabels[rule.unit];
  if (rule.effect.kind === 'capFen') {
    const capFen = rule.effect.amountFen;
    const excessFen = Math.max(0, input.amountFen - capFen);
    return {
      status: excessFen > 0 ? 'exceeds_limit' : 'within_limit',
      capFen,
      totalCapFen: capFen,
      nightsCount: 1,
      excessFen,
      deltaFen: input.amountFen - capFen,
      unitLabel,
      explanation: excessFen > 0
        ? `超出限额 ¥${capFen / 100}/${unitLabel}，超额 ¥${excessFen / 100}。`
        : `未超限额（标准 ¥${capFen / 100}/${unitLabel}，结余 ¥${(capFen - input.amountFen) / 100}）。`,
      sources: [source],
    };
  }
  if (rule.effect.kind === 'requiresApproval') {
    return {
      status: 'requires_approval', capFen: null, totalCapFen: null, nightsCount: 1, excessFen: 0, deltaFen: 0, unitLabel,
      explanation: '该类目无自动免审限额，按制度要求须提交财务审批。', sources: [source],
    };
  }
  return {
    status: 'allowed', capFen: null, totalCapFen: null, nightsCount: 1, excessFen: 0, deltaFen: 0, unitLabel,
    explanation: `符合制度允许范围：${formatRuleLimit(rule)}。`, sources: [source],
  };
}

export function policyChunks(db: DatabaseSync, scope: PolicyScope, versions: readonly ScopedVersion[], date: string): Chunk[] {
  const ids = versions.map(({ versionId }) => versionId);
  if (!ids.length) return [];
  const byId = new Map(versions.map((version) => [version.versionId, version]));
  return db.prepare(`SELECT version_id, section_json FROM policy_sections WHERE tenant_id = ? AND version_id IN (${bind(ids)})
    ORDER BY version_id, ordinal`).all(scope.tenantId, ...ids).map((row) => {
    const { anchorId, title, text, topics, keywords } = JSON.parse(String(row.section_json)) as SeedSection;
    const version = byId.get(String(row.version_id))!;
    return { source: { versionId: version.versionId, anchorId, applicableOn: date, title: version.title, versionLabel: version.versionLabel },
      title, text, topics, keywords };
  });
}

export function searchPolicyText(db: DatabaseSync, scope: PolicyScope, query: string, allowed: readonly Chunk[]) {
  const terms = indexTokens(query.slice(0, 1_200)).filter((term) => term.length >= 2).slice(0, 24);
  const ids = [...new Set(allowed.map(({ source }) => source.versionId))];
  if (!terms.length || !ids.length) return [];
  const byAnchor = new Map(allowed.map((chunk) => [chunk.source.anchorId, chunk]));
  return db.prepare(`SELECT anchor_id FROM policy_fts WHERE policy_fts MATCH ? AND tenant_id = ?
    AND version_id IN (${bind(ids)}) ORDER BY bm25(policy_fts), anchor_id LIMIT 20`)
    .all(terms.map((term) => `"${term}"`).join(' OR '), scope.tenantId, ...ids)
    .flatMap((row) => { const chunk = byAnchor.get(String(row.anchor_id)); return chunk ? [chunk] : []; });
}

export function readIndexVectors(db: DatabaseSync, scope: PolicyScope, revision: string, index: VectorIndex, chunks: readonly Chunk[]) {
  const get = db.prepare(`SELECT vector_json FROM policy_vectors WHERE tenant_id = ? AND index_revision = ? AND provider = ?
    AND model = ? AND dimension = ? AND version_id = ? AND anchor_id = ?`);
  return chunks.map(({ source }) => {
    const row = get.get(scope.tenantId, revision, index.provider, index.model, index.dimension, source.versionId, source.anchorId);
    return row ? JSON.parse(String(row.vector_json)) as number[] : undefined;
  });
}

export function saveIndexVectors(db: DatabaseSync, scope: PolicyScope, revision: string, index: VectorIndex,
  chunks: readonly Chunk[], vectors: number[][]) {
  transaction(db, () => {
    const add = db.prepare(`INSERT INTO policy_vectors VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    for (const [position, { source }] of chunks.entries()) {
      add.run(scope.tenantId, revision, index.provider, index.model, index.dimension, source.versionId, source.anchorId, JSON.stringify(vectors[position]));
    }
  });
}
