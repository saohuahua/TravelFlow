import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import type {
  DepartureReminder,
  TransportSegmentUpdateData,
  TransportStatus,
  TripUpdatesProjection,
  UpdateEnvelope,
  WeatherDayForecast,
  WeatherUpdateData,
} from '@travelflow/shared/trip-updates';
import { tripDetail } from './demo-repository';
import { transaction } from './sqlite';

export interface TripUpdatesConfig {
  weatherProvider: string;
  weatherBaseUrl: string;
  weatherGeocodeUrl: string;
  flightProvider: string;
  flightBaseUrl: string;
  flightApiKey: string;
  railProvider: string;
  railBaseUrl: string;
  railApiKey: string;
}

export interface TripUpdatesOptions {
  refresh?: boolean;
  leadMinutes?: number;
  channel?: 'all' | 'weather' | 'flight' | 'rail';
  config?: Partial<TripUpdatesConfig>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const WEATHER_TTL_MS = 30 * 60 * 1000;
const TRANSPORT_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 3500;
const inFlight = new Map<string, Promise<unknown>>();
const geocodeCache = new Map<string, { lat: number; lon: number; expiresAt: number }>();

function defaultConfig(): TripUpdatesConfig {
  const cfg = typeof useRuntimeConfig === 'function' ? useRuntimeConfig() : ({} as Record<string, string>);
  return {
    weatherProvider: String(cfg.updatesWeatherProvider ?? ''),
    weatherBaseUrl: String(cfg.updatesWeatherBaseUrl ?? 'https://api.open-meteo.com'),
    weatherGeocodeUrl: String(cfg.updatesWeatherGeocodeUrl ?? 'https://geocoding-api.open-meteo.com'),
    flightProvider: String(cfg.updatesFlightProvider ?? ''),
    flightBaseUrl: String(cfg.updatesFlightBaseUrl ?? ''),
    flightApiKey: String(cfg.updatesFlightApiKey ?? ''),
    railProvider: String(cfg.updatesRailProvider ?? ''),
    railBaseUrl: String(cfg.updatesRailBaseUrl ?? ''),
    railApiKey: String(cfg.updatesRailApiKey ?? ''),
  };
}

function isAllowlistedUrl(raw: string, allowedOrigin?: string): boolean {
  try {
    const parsed = new URL(raw);
    const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) return false;
    if (allowedOrigin) {
      const base = new URL(allowedOrigin);
      if (parsed.origin !== base.origin) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function wmoDescription(code: number): string {
  if (code === 0) return '晴';
  if (code === 1 || code === 2) return '多云';
  if (code === 3) return '阴';
  if (code === 45 || code === 48) return '雾';
  if (code >= 51 && code <= 57) return '毛毛雨';
  if (code >= 61 && code <= 67) return '雨';
  if (code >= 71 && code <= 77) return '雪';
  if (code >= 80 && code <= 82) return '阵雨';
  if (code >= 95) return '雷暴';
  return '天气有变化';
}

function weatherAdvice(days: WeatherDayForecast[]): string {
  const wet = days.some((d) => (d.precipitationMm ?? 0) >= 0.5 || /雨|雪|雷/.test(d.summary));
  const minT = Math.min(...days.map((d) => d.tempMinC));
  const maxT = Math.max(...days.map((d) => d.tempMaxC));
  const parts: string[] = [];
  if (wet) parts.push('有降水记录，建议随身备伞');
  if (minT <= 10) parts.push('早晚偏凉，注意保暖');
  else if (maxT >= 28) parts.push('白天气温较高，注意防晒补水');
  return parts.join('；') || '气温适宜，按常规差旅着装即可';
}

function readCached<T>(
  db: DatabaseSync,
  tenantId: string,
  tripId: string,
  tripVersion: number,
  channel: 'weather' | 'flight' | 'rail',
  segmentKey: string,
  source: string,
): { state: 'ready' | 'stale'; observedAt: string; expiresAt: string; data: T; previousData: T | null } | null {
  const row = db.prepare(`SELECT state, observed_at, expires_at, payload_json, previous_payload_json
    FROM demo_trip_updates_cache
    WHERE tenant_id = ? AND trip_id = ? AND trip_version = ? AND channel = ? AND segment_key = ? AND source = ?`)
    .get(tenantId, tripId, tripVersion, channel, segmentKey, source) as
    | { state: 'ready' | 'stale'; observed_at: string; expires_at: string; payload_json: string; previous_payload_json: string | null }
    | undefined;
  if (!row) return null;
  return {
    state: row.state,
    observedAt: row.observed_at,
    expiresAt: row.expires_at,
    data: JSON.parse(row.payload_json) as T,
    previousData: row.previous_payload_json ? (JSON.parse(row.previous_payload_json) as T) : null,
  };
}

function writeCached(
  db: DatabaseSync,
  tenantId: string,
  tripId: string,
  tripVersion: number,
  channel: 'weather' | 'flight' | 'rail',
  segmentKey: string,
  source: string,
  state: 'ready' | 'stale',
  observedAt: string,
  expiresAt: string,
  data: unknown,
  previousData: unknown,
) {
  transaction(db, () => {
    db.prepare(`INSERT INTO demo_trip_updates_cache
      (tenant_id, trip_id, trip_version, channel, segment_key, source, state, observed_at, expires_at, payload_json, previous_payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, trip_id, trip_version, channel, segment_key, source) DO UPDATE SET
        state = excluded.state,
        observed_at = excluded.observed_at,
        expires_at = excluded.expires_at,
        payload_json = excluded.payload_json,
        previous_payload_json = COALESCE(excluded.previous_payload_json, demo_trip_updates_cache.previous_payload_json),
        updated_at = excluded.updated_at`)
      .run(
        tenantId, tripId, tripVersion, channel, segmentKey, source, state, observedAt, expiresAt,
        JSON.stringify(data), previousData ? JSON.stringify(previousData) : null, observedAt,
      );
  });
}

function markStale(
  db: DatabaseSync,
  tenantId: string,
  tripId: string,
  tripVersion: number,
  channel: 'weather' | 'flight' | 'rail',
  segmentKey: string,
  source: string,
  nowIso: string,
) {
  transaction(db, () => {
    db.prepare(`UPDATE demo_trip_updates_cache SET state = 'stale', updated_at = ?
      WHERE tenant_id = ? AND trip_id = ? AND trip_version = ? AND channel = ? AND segment_key = ? AND source = ?`)
      .run(nowIso, tenantId, tripId, tripVersion, channel, segmentKey, source);
  });
}

async function coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => { inFlight.delete(key); });
  inFlight.set(key, promise);
  return promise;
}

const cityCoordFallback: Record<string, { lat: number; lon: number }> = {
  深圳: { lat: 22.5431, lon: 114.0579 },
  上海: { lat: 31.2304, lon: 121.4737 },
  北京: { lat: 39.9042, lon: 116.4074 },
  广州: { lat: 23.1291, lon: 113.2644 },
  杭州: { lat: 30.2741, lon: 120.1551 },
  成都: { lat: 30.5728, lon: 104.0668 },
  南京: { lat: 32.0603, lon: 118.7969 },
  苏州: { lat: 31.2989, lon: 120.5853 },
  武汉: { lat: 30.5928, lon: 114.3055 },
  西安: { lat: 34.3416, lon: 108.9398 },
};

async function resolveCityCoords(
  city: string,
  geocodeBaseUrl: string,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<{ lat: number; lon: number } | null> {
  const cached = geocodeCache.get(city);
  if (cached && cached.expiresAt > nowMs) return { lat: cached.lat, lon: cached.lon };
  const url = `${geocodeBaseUrl.replace(/\/$/, '')}/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`;
  if (!isAllowlistedUrl(url, geocodeBaseUrl)) return cityCoordFallback[city] ?? null;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) return cityCoordFallback[city] ?? null;
    const json = (await res.json()) as { results?: { latitude?: number; longitude?: number }[] };
    const hit = json.results?.[0];
    if (typeof hit?.latitude === 'number' && typeof hit?.longitude === 'number') {
      geocodeCache.set(city, { lat: hit.latitude, lon: hit.longitude, expiresAt: nowMs + 24 * 60 * 60 * 1000 });
      return { lat: hit.latitude, lon: hit.longitude };
    }
  } catch {
    // Fallback to fixed canonical coordinates for known cities only when geocoder times out.
  }
  return cityCoordFallback[city] ?? null;
}

async function resolveWeather(
  db: DatabaseSync,
  identity: Identity,
  trip: { id: string; version: number; toCity: string; startDate: string; endDate: string },
  cfg: TripUpdatesConfig,
  fetchImpl: typeof fetch,
  now: () => Date,
  refresh: boolean,
): Promise<UpdateEnvelope<WeatherUpdateData>> {
  const provider = cfg.weatherProvider.trim();
  if (!provider) {
    return { state: 'unconfigured', retryable: false, reason: '尚未配置目的地天气数据源' };
  }
  if (provider !== 'open-meteo') {
    return { state: 'unconfigured', retryable: false, reason: `未支持的天气通道：${provider}` };
  }
  const source = 'Open-Meteo (Asia/Shanghai)';
  const segmentKey = `${trip.toCity}:${trip.startDate}:${trip.endDate}`;
  const nowDate = now();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const cached = readCached<WeatherUpdateData>(db, identity.tenantId, trip.id, trip.version, 'weather', segmentKey, source);
  if (cached && !refresh && Date.parse(cached.expiresAt) > nowMs) {
    return { state: 'ready', source, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
  }

  return coalesce(`${identity.tenantId}:${trip.id}:${trip.version}:weather:${segmentKey}:${source}`, async () => {
    const coords = await resolveCityCoords(trip.toCity, cfg.weatherGeocodeUrl, fetchImpl, nowMs);
    if (!coords) {
      return { state: 'ambiguous', retryable: false, source, reason: `无法定位目的地城市「${trip.toCity}」` };
    }
    const base = cfg.weatherBaseUrl.replace(/\/$/, '');
    const url = `${base}/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=Asia%2FShanghai&start_date=${encodeURIComponent(trip.startDate)}&end_date=${encodeURIComponent(trip.endDate)}`;
    if (!isAllowlistedUrl(url, cfg.weatherBaseUrl)) {
      return { state: 'unconfigured', retryable: false, reason: '天气接口域名未列入允许名单' };
    }
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (res.status === 400) {
        return { state: 'out_of_range', retryable: false, source, reason: '行程日期超出天气预报有效范围' };
      }
      if (!res.ok) {
        if (cached) {
          markStale(db, identity.tenantId, trip.id, trip.version, 'weather', segmentKey, source, nowIso);
          return { state: 'stale', source, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
        }
        return { state: 'unavailable', retryable: res.status === 429 || res.status >= 500, source, reason: `天气服务返回 ${res.status}` };
      }
      const payload = (await res.json()) as {
        daily?: {
          time?: string[];
          weather_code?: (number | null)[];
          temperature_2m_max?: (number | null)[];
          temperature_2m_min?: (number | null)[];
          precipitation_sum?: (number | null)[];
        };
      };
      const times = payload.daily?.time ?? [];
      const codes = payload.daily?.weather_code ?? [];
      const maxes = payload.daily?.temperature_2m_max ?? [];
      const mins = payload.daily?.temperature_2m_min ?? [];
      const precips = payload.daily?.precipitation_sum ?? [];
      const days: WeatherDayForecast[] = [];
      for (let i = 0; i < times.length; i += 1) {
        const date = times[i];
        const minC = mins[i];
        const maxC = maxes[i];
        if (!date || typeof minC !== 'number' || typeof maxC !== 'number') continue;
        days.push({
          date,
          summary: wmoDescription(typeof codes[i] === 'number' ? codes[i]! : -1),
          tempMinC: Math.round(minC * 10) / 10,
          tempMaxC: Math.round(maxC * 10) / 10,
          ...(typeof precips[i] === 'number' ? { precipitationMm: Math.round(precips[i]! * 10) / 10 } : {}),
        });
      }
      if (!days.length) {
        return { state: 'out_of_range', retryable: false, source, reason: '目标日期暂无天气预报数据' };
      }
      const minAll = Math.min(...days.map((d) => d.tempMinC));
      const maxAll = Math.max(...days.map((d) => d.tempMaxC));
      const data: WeatherUpdateData = {
        city: trip.toCity,
        startDate: trip.startDate,
        endDate: trip.endDate,
        days,
        summary: `${days[0]!.summary} · ${minAll}–${maxAll}°C`,
        advice: weatherAdvice(days),
      };
      const expiresAt = new Date(nowMs + WEATHER_TTL_MS).toISOString();
      writeCached(db, identity.tenantId, trip.id, trip.version, 'weather', segmentKey, source, 'ready', nowIso, expiresAt, data, cached?.data ?? null);
      return { state: 'ready', source, observedAt: nowIso, expiresAt, data };
    } catch {
      if (cached) {
        markStale(db, identity.tenantId, trip.id, trip.version, 'weather', segmentKey, source, nowIso);
        return { state: 'stale', source, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
      }
      return { state: 'unavailable', retryable: true, source, reason: '天气服务暂不可达，请稍后手动刷新' };
    }
  });
}

function readTripSegmentRefs(db: DatabaseSync, identity: Identity, tripId: string) {
  const rows = db.prepare(`SELECT att.result_json
    FROM demo_attachments a
    JOIN demo_attachment_attempts att ON att.attachment_id = a.id AND att.attempt = a.active_attempt
    WHERE a.tenant_id = ? AND a.actor_id = ? AND a.trip_id = ? AND att.status = 'ready' AND att.result_json IS NOT NULL`)
    .all(identity.tenantId, identity.actorId, tripId) as { result_json: string }[];
  const flights = new Set<string>();
  const rails = new Set<string>();
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.result_json) as { fact?: { kind?: string; documentRef?: string; orderRef?: string } };
      const fact = parsed.fact;
      if (!fact) continue;
      const ref = fact.documentRef?.trim();
      if (!ref) continue;
      if (fact.kind === 'flight_order' || fact.kind === 'flight_itinerary') flights.add(ref);
      else if (fact.kind === 'rail_ticket') rails.add(ref);
    } catch { /* ignore invalid JSON */ }
  }
  return { flights: [...flights], rails: [...rails] };
}

function transportChanged(prev: TransportSegmentUpdateData | null, next: Omit<TransportSegmentUpdateData, 'changed'>): boolean {
  if (!prev) return false;
  return prev.status !== next.status
    || prev.estimatedDeparture !== next.estimatedDeparture
    || prev.actualDeparture !== next.actualDeparture
    || prev.estimatedArrival !== next.estimatedArrival
    || prev.terminalOrStation !== next.terminalOrStation;
}

async function resolveTransport(
  db: DatabaseSync,
  identity: Identity,
  trip: { id: string; version: number; fromCity: string; toCity: string; startDate: string },
  channel: 'flight' | 'rail',
  identifiers: string[],
  provider: string,
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  now: () => Date,
  refresh: boolean,
): Promise<UpdateEnvelope<TransportSegmentUpdateData>> {
  const label = channel === 'flight' ? '航班动态' : '铁路动态';
  if (!provider.trim() || !baseUrl.trim() || !apiKey.trim()) {
    return { state: 'unconfigured', retryable: false, reason: `尚未配置${label}实时数据源` };
  }
  if (identifiers.length !== 1) {
    return {
      state: 'ambiguous',
      retryable: false,
      source: provider,
      reason: identifiers.length === 0 ? `未识别到唯一的${channel === 'flight' ? '航班号' : '车次号'}，请向预订渠道核对` : `检测到多个${channel === 'flight' ? '航班' : '车次'}号，暂不自动匹配`,
    };
  }
  const identifier = identifiers[0]!;
  const segmentKey = `${identifier}:${trip.startDate}`;
  const nowDate = now();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const cached = readCached<TransportSegmentUpdateData>(db, identity.tenantId, trip.id, trip.version, channel, segmentKey, provider);
  if (cached && !refresh && Date.parse(cached.expiresAt) > nowMs) {
    return { state: 'ready', source: provider, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
  }

  const endpoint = `${baseUrl.replace(/\/$/, '')}/status?kind=${channel}&identifier=${encodeURIComponent(identifier)}&date=${encodeURIComponent(trip.startDate)}&origin=${encodeURIComponent(trip.fromCity)}&destination=${encodeURIComponent(trip.toCity)}`;
  if (!isAllowlistedUrl(endpoint, baseUrl)) {
    return { state: 'unconfigured', retryable: false, reason: `${label}服务域名未列入允许名单` };
  }

  return coalesce(`${identity.tenantId}:${trip.id}:${trip.version}:${channel}:${segmentKey}:${provider}`, async () => {
    try {
      const res = await fetchImpl(endpoint, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (res.status === 404 || res.status === 422) {
        return { state: 'ambiguous', retryable: false, source: provider, reason: `未匹配到 ${identifier} 在 ${trip.startDate} 的唯一班次` };
      }
      if (!res.ok) {
        if (cached) {
          markStale(db, identity.tenantId, trip.id, trip.version, channel, segmentKey, provider, nowIso);
          return { state: 'stale', source: provider, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
        }
        return { state: 'unavailable', retryable: res.status === 429 || res.status >= 500, source: provider, reason: `${label}服务返回 ${res.status}` };
      }
      const raw = (await res.json()) as {
        status?: TransportStatus;
        scheduledDeparture?: string;
        estimatedDeparture?: string;
        actualDeparture?: string;
        scheduledArrival?: string;
        estimatedArrival?: string;
        terminalOrStation?: string;
      };
      const baseData: Omit<TransportSegmentUpdateData, 'changed'> = {
        kind: channel,
        identifier,
        serviceDate: trip.startDate,
        origin: trip.fromCity,
        destination: trip.toCity,
        ...(raw.scheduledDeparture ? { scheduledDeparture: raw.scheduledDeparture } : {}),
        ...(raw.estimatedDeparture ? { estimatedDeparture: raw.estimatedDeparture } : {}),
        ...(raw.actualDeparture ? { actualDeparture: raw.actualDeparture } : {}),
        ...(raw.scheduledArrival ? { scheduledArrival: raw.scheduledArrival } : {}),
        ...(raw.estimatedArrival ? { estimatedArrival: raw.estimatedArrival } : {}),
        ...(raw.terminalOrStation ? { terminalOrStation: raw.terminalOrStation } : {}),
        ...(cached?.data.terminalOrStation && raw.terminalOrStation && cached.data.terminalOrStation !== raw.terminalOrStation
          ? { previousTerminalOrStation: cached.data.terminalOrStation } : {}),
        status: raw.status ?? 'unknown',
      };
      const data: TransportSegmentUpdateData = {
        ...baseData,
        changed: transportChanged(cached?.data ?? null, baseData),
      };
      const expiresAt = new Date(nowMs + TRANSPORT_TTL_MS).toISOString();
      writeCached(db, identity.tenantId, trip.id, trip.version, channel, segmentKey, provider, 'ready', nowIso, expiresAt, data, cached?.data ?? null);
      return { state: 'ready', source: provider, observedAt: nowIso, expiresAt, data };
    } catch {
      if (cached) {
        markStale(db, identity.tenantId, trip.id, trip.version, channel, segmentKey, provider, nowIso);
        return { state: 'stale', source: provider, observedAt: cached.observedAt, expiresAt: cached.expiresAt, data: cached.data };
      }
      return { state: 'unavailable', retryable: true, source: provider, reason: `${label}服务暂不可达，请稍后重试` };
    }
  });
}

function buildReminders(
  trip: { id: string; version: number; fromCity: string; toCity: string; startDate: string },
  leadMinutes: number,
  weather: UpdateEnvelope<WeatherUpdateData>,
  flight: UpdateEnvelope<TransportSegmentUpdateData>,
  rail: UpdateEnvelope<TransportSegmentUpdateData>,
): DepartureReminder[] {
  const seen = new Set<string>();
  const reminders: DepartureReminder[] = [];
  const push = (r: DepartureReminder) => {
    const dedupeKey = `${trip.id}:${trip.version}:${r.kind}:${r.itemKey}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    reminders.push(r);
  };

  for (const [key, env] of [['flight', flight], ['rail', rail]] as const) {
    if (env.state !== 'ready' && env.state !== 'stale') continue;
    const departure = env.data.estimatedDeparture ?? env.data.scheduledDeparture;
    if (!departure) continue;
    const depMs = Date.parse(departure);
    if (!Number.isFinite(depMs)) continue;
    const remindAt = new Date(depMs - leadMinutes * 60 * 1000).toISOString();
    push({
      id: `${trip.id}-v${trip.version}-${key}-${env.data.identifier}`,
      kind: 'transport',
      itemKey: `departure-${key}-${env.data.identifier}`,
      sourceVersion: trip.version,
      title: `${env.data.kind === 'flight' ? '航班' : '车次'} ${env.data.identifier} 出发提醒（提前 ${leadMinutes} 分钟）`,
      at: remindAt,
      detail: `${env.data.origin} → ${env.data.destination} · 计划/预计 ${departure}${env.state === 'stale' ? '（数据已过期，请核对最新动态）' : ''}`,
      requiresSelfCheck: true,
    });
  }

  if (weather.state === 'ready') {
    const wetDay = weather.data.days.find((d) => (d.precipitationMm ?? 0) >= 0.5 || /雨|雪|雷/.test(d.summary));
    if (wetDay) {
      push({
        id: `${trip.id}-v${trip.version}-weather-${wetDay.date}`,
        kind: 'weather',
        itemKey: `weather-${wetDay.date}`,
        sourceVersion: trip.version,
        title: `${weather.data.city} ${wetDay.date} ${wetDay.summary}`,
        at: `${wetDay.date}T08:00:00+08:00`,
        detail: `${wetDay.tempMinC}–${wetDay.tempMaxC}°C · ${weather.data.advice}`,
        requiresSelfCheck: true,
      });
    }
  }

  return reminders;
}

export async function readTripUpdates(
  db: DatabaseSync,
  identity: Identity,
  tripId: string,
  options: TripUpdatesOptions = {},
): Promise<TripUpdatesProjection> {
  const baseTrip = tripDetail(db, identity, tripId);
  const versionRow = db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(identity.tenantId, identity.actorId, tripId) as { version: number } | undefined;
  const trip = { ...baseTrip, version: versionRow?.version ?? 1 };
  const cfg: TripUpdatesConfig = { ...defaultConfig(), ...(options.config ?? {}) };
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const refresh = Boolean(options.refresh);
  const leadMinutes = options.leadMinutes ?? 120;
  const channel = options.channel ?? 'all';
  const refs = readTripSegmentRefs(db, identity, trip.id);

  const unconfigured: UpdateEnvelope<never> = { state: 'unconfigured', retryable: false, reason: '未请求该通道' };
  const [weather, flight, rail] = await Promise.all([
    channel === 'all' || channel === 'weather'
      ? resolveWeather(db, identity, trip, cfg, fetchImpl, now, refresh)
      : Promise.resolve(unconfigured),
    channel === 'all' || channel === 'flight'
      ? resolveTransport(db, identity, trip, 'flight', refs.flights, cfg.flightProvider, cfg.flightBaseUrl, cfg.flightApiKey, fetchImpl, now, refresh)
      : Promise.resolve(unconfigured),
    channel === 'all' || channel === 'rail'
      ? resolveTransport(db, identity, trip, 'rail', refs.rails, cfg.railProvider, cfg.railBaseUrl, cfg.railApiKey, fetchImpl, now, refresh)
      : Promise.resolve(unconfigured),
  ]);

  return {
    tripId: trip.id,
    tripVersion: trip.version,
    fetchedAt: now().toISOString(),
    leadMinutes,
    weather,
    flight,
    rail,
    reminders: buildReminders(trip, leadMinutes, weather, flight, rail),
  };
}
