import { createHmac, timingSafeEqual } from 'node:crypto';
import { CalendarPreviewSchema } from '@travelflow/shared/protocol';

// D6 simulation: a single synthetic subscription, with no network or command access.
type Grant = { tenant:string; secret:string; expires:number; eventId:string; tripId?:string; revoked?:boolean };
type Trip = { id:string; tenant:string; meetingEnd:string; departure?:string; transferMinutes?:number; bufferMinutes?:number };
type Suggestion = { tripId:string; version:number; end:string; shortMinutes:number | null; action:'重新试算' };

export function calendarPreview(grant: Grant, trip: Readonly<Trip>) {
  let version = 0;
  let suggestion: Suggestion | null = null;
  return {
    pending: () => grant.revoked ? null : suggestion,
    dismiss() { suggestion = null; },
    receive(raw:string, signature:string, now:number) {
      if (grant.revoked || now >= grant.expires || !grant.secret) {
        suggestion = null;
        return 'inactive';
      }
      if (raw.length > 2048 || !/^[a-f0-9]{64}$/.test(signature)) return 'invalid';
      const expected = createHmac('sha256',grant.secret).update(raw).digest();
      if (!timingSafeEqual(expected,Buffer.from(signature,'hex'))) return 'invalid';
      let value: unknown;
      try { value = JSON.parse(raw); } catch { return 'invalid'; }
      const parsed = CalendarPreviewSchema.safeParse(value);
      if (!parsed.success) return 'invalid';
      const event = parsed.data;
      if (grant.tenant !== event.tenant || trip.tenant !== grant.tenant || grant.eventId !== event.eventId) return 'invalid';
      if (version >= event.version) return 'ignored';
      if (event.cancelled) {
        version = event.version;
        suggestion = null;
        return 'cancelled';
      }
      if (grant.tripId !== trip.id) return 'needs_link';
      if (!event.end || !Number.isFinite(Date.parse(event.end))) return 'invalid';
      version = event.version;
      suggestion = null;
      const end = Date.parse(event.end);
      if (end === Date.parse(trip.meetingEnd)) return 'unchanged';
      const { departure, transferMinutes, bufferMinutes } = trip;
      const known = departure && Number.isFinite(Date.parse(departure)) && transferMinutes !== undefined
        && bufferMinutes !== undefined && transferMinutes >= 0 && bufferMinutes >= 0;
      const shortMinutes = known ? Math.max(0, Math.ceil((end-Date.parse(departure))/60000 + transferMinutes + bufferMinutes)) : null;
      suggestion = {tripId:trip.id, version, end:event.end, shortMinutes, action:'重新试算'};
      return shortMinutes ? 'conflict' : 'review';
    },
  };
}
