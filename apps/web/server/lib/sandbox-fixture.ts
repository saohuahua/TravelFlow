import type { DatabaseSync } from 'node:sqlite';
import type { FrozenStay } from '@travelflow/ai-core/policy/sandbox';

export const lodgingFixtureVersion = 'lodging-replay-v1';
export const enterpriseMixVersion = 'enterprise-mix-v1';

export const frozenLodgingStays: readonly FrozenStay[] = [44_000, 45_000, 48_000, 52_000].flatMap((actualFen, group) =>
  Array.from({ length: 5 }, (_, index) => ({
    sampleId: 'STAY-' + String(group * 5 + index + 1).padStart(2, '0'),
    serviceDate: '2026-12-01',
    checkOut: '2026-12-02',
    level: index % 2 === 0 ? 'P5' : 'P6',
    cityTier: 1,
    actualFen,
    cityName: '深圳',
    departmentId: 'solutions',
    note: '标准基线样本',
  })),
);

const TIER1_CITIES = new Set(['北京', '上海', '广州', '深圳']);

function nextIsoDay(isoDate: string): string {
  const date = new Date(isoDate + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return isoDate;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function buildEnterpriseMixStays(db: DatabaseSync, tenantId: string): FrozenStay[] {
  const dbRows = db.prepare(`
    SELECT t.id AS trip_id, t.to_city, t.start_date, t.end_date,
      json_extract(x.result_json, '$.fact.amountFen') AS hotel_fen,
      json_extract(x.result_json, '$.fact.serviceDate') AS service_date
    FROM demo_trips t
    LEFT JOIN demo_attachments a ON a.tenant_id = t.tenant_id AND a.trip_id = t.id
    LEFT JOIN demo_attachment_attempts x ON x.attachment_id = a.id AND x.attempt = a.active_attempt
      AND json_extract(x.result_json, '$.fact.kind') = 'hotel_invoice'
    WHERE t.tenant_id = ?
    ORDER BY t.start_date DESC, t.id
    LIMIT 8
  `).all(tenantId) as Array<{
    trip_id: string;
    to_city: string;
    start_date: string;
    end_date: string;
    hotel_fen: number | null;
    service_date: string | null;
  }>;

  const dbSamples: FrozenStay[] = dbRows.map((row, idx) => {
    const start = row.service_date ?? row.start_date;
    const nights = Math.max(1, Math.round((Date.parse(row.end_date) - Date.parse(row.start_date)) / 86_400_000));
    const nightlyFen = row.hotel_fen ? Math.round(Number(row.hotel_fen) / nights) : 45_000;
    const cityTier = TIER1_CITIES.has(row.to_city) ? 1 : 2;
    return {
      sampleId: `DB-${row.trip_id}`,
      serviceDate: start,
      checkOut: nextIsoDay(start),
      level: idx % 2 === 0 ? 'P5' : 'P6',
      cityTier,
      actualFen: Math.max(24_000, Math.min(78_000, nightlyFen)),
      cityName: row.to_city,
      departmentId: 'solutions',
      note: '关联库内行程',
    };
  });

  const supplementary: FrozenStay[] = [
    { sampleId: 'MIX-01', serviceDate: '2026-11-18', checkOut: '2026-11-19', level: 'P3', cityTier: 1, actualFen: 36_000, cityName: '北京', departmentId: 'general', note: '一线低职级样本' },
    { sampleId: 'MIX-02', serviceDate: '2026-11-19', checkOut: '2026-11-20', level: 'P4', cityTier: 1, actualFen: 42_000, cityName: '上海', departmentId: 'general', note: '一线低职级超标边界' },
    { sampleId: 'MIX-03', serviceDate: '2026-11-21', checkOut: '2026-11-22', level: 'P5', cityTier: 1, actualFen: 46_000, cityName: '上海', departmentId: 'general', note: '通用部门一线' },
    { sampleId: 'MIX-04', serviceDate: '2026-11-22', checkOut: '2026-11-23', level: 'P6', cityTier: 1, actualFen: 49_500, cityName: '深圳', departmentId: 'solutions', note: '解决方案部一线' },
    { sampleId: 'MIX-05', serviceDate: '2026-11-25', checkOut: '2026-11-26', level: 'P5', cityTier: 2, actualFen: 38_000, cityName: '成都', departmentId: 'general', note: '通用二线标准' },
    { sampleId: 'MIX-06', serviceDate: '2026-11-26', checkOut: '2026-11-27', level: 'P6', cityTier: 2, actualFen: 41_500, cityName: '杭州', departmentId: 'solutions', note: '部门二线特则对比' },
    { sampleId: 'MIX-07', serviceDate: '2026-11-28', checkOut: '2026-11-29', level: 'P7', cityTier: 1, actualFen: 61_000, cityName: '广州', departmentId: 'general', note: '高职级一线' },
    { sampleId: 'MIX-08', serviceDate: '2026-11-30', checkOut: '2026-12-01', level: 'P8', cityTier: 1, actualFen: 68_000, cityName: '北京', departmentId: 'solutions', note: '高职级旺季调价' },
    { sampleId: 'MIX-09', serviceDate: '2026-12-03', checkOut: '2026-12-04', level: 'P5', cityTier: 1, actualFen: 51_500, cityName: '深圳', departmentId: 'solutions', note: '会展周住宿上浮' },
    { sampleId: 'MIX-10', serviceDate: '2026-12-05', checkOut: '2026-12-06', level: 'P6', cityTier: 2, actualFen: 43_000, cityName: '武汉', departmentId: 'solutions', note: '二线协议上限临界' },
    { sampleId: 'MIX-11', serviceDate: '2026-12-08', checkOut: '2026-12-09', level: 'P4', cityTier: 2, actualFen: 33_500, cityName: '苏州', departmentId: 'general', note: '二线低职级样本' },
    { sampleId: 'MIX-12', serviceDate: '2026-12-10', checkOut: '2026-12-11', level: 'P7', cityTier: 2, actualFen: 52_000, cityName: '成都', departmentId: 'general', note: '高职级二线样本' },
  ];

  const seen = new Set<string>();
  const combined: FrozenStay[] = [];
  for (const item of [...dbSamples, ...supplementary]) {
    if (seen.has(item.sampleId)) continue;
    seen.add(item.sampleId);
    combined.push(item);
  }
  return combined;
}
