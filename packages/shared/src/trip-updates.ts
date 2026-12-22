import { z } from 'zod';

export type UpdateEnvelope<T> =
  | {
      state: 'ready' | 'stale';
      source: string;
      observedAt: string;
      expiresAt: string;
      data: T;
    }
  | {
      state: 'unconfigured' | 'ambiguous' | 'unavailable' | 'out_of_range';
      retryable: boolean;
      reason?: string;
      source?: string;
    };

export interface WeatherDayForecast {
  date: string;
  summary: string;
  tempMinC: number;
  tempMaxC: number;
  precipitationMm?: number;
}

export interface WeatherUpdateData {
  city: string;
  startDate: string;
  endDate: string;
  days: WeatherDayForecast[];
  summary: string;
  advice: string;
}

export type TransportStatus = 'on_time' | 'delayed' | 'cancelled' | 'gate_changed' | 'station_changed' | 'unknown';

export interface TransportSegmentUpdateData {
  kind: 'flight' | 'rail';
  identifier: string;
  serviceDate: string;
  origin: string;
  destination: string;
  scheduledDeparture?: string;
  estimatedDeparture?: string;
  actualDeparture?: string;
  scheduledArrival?: string;
  estimatedArrival?: string;
  terminalOrStation?: string;
  previousTerminalOrStation?: string;
  status: TransportStatus;
  changed: boolean;
}

export interface DepartureReminder {
  id: string;
  kind: 'departure' | 'weather' | 'transport';
  itemKey: string;
  sourceVersion: number;
  title: string;
  at: string;
  detail: string;
  requiresSelfCheck: boolean;
}

export interface TripUpdatesProjection {
  tripId: string;
  tripVersion: number;
  fetchedAt: string;
  leadMinutes: number;
  weather: UpdateEnvelope<WeatherUpdateData>;
  flight: UpdateEnvelope<TransportSegmentUpdateData>;
  rail: UpdateEnvelope<TransportSegmentUpdateData>;
  reminders: DepartureReminder[];
}

export const TripUpdatesQuerySchema = z.strictObject({
  refresh: z.enum(['0', '1', 'true', 'false']).optional(),
  leadMinutes: z.coerce.number().int().min(15).max(480).optional(),
  channel: z.enum(['all', 'weather', 'flight', 'rail']).optional(),
});
