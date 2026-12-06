import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { H3Event } from 'h3';

export const probeCookie = 'travelflow_probe';
const sessionToken = randomBytes(32).toString('hex');

export function requireProbe(event: H3Event) {
  const address = event.node.req.socket.remoteAddress;
  if (useRuntimeConfig(event).probeEnabled !== true || (address !== '127.0.0.1' && address !== '::1')) {
    throw createError({ statusCode: 404 });
  }
  setResponseHeader(event, 'Cache-Control', 'no-store');
}

export function issueProbeSession(event: H3Event) {
  // The probe is exercised over loopback HTTP only.
  if (getRequestHeader(event, 'origin') !== getRequestURL(event).origin) {
    throw createError({ statusCode: 403 });
  }
  setCookie(event, probeCookie, sessionToken, { path: '/api/_probe', httpOnly: true, sameSite: 'strict' });
}

export function requireProbeSession(event: H3Event) {
  requireProbe(event);
  const cookie = Buffer.from(getCookie(event, probeCookie) ?? '');
  if (cookie.length !== sessionToken.length || !timingSafeEqual(cookie, Buffer.from(sessionToken))) {
    throw createError({ statusCode: 401 });
  }
}

export function requireProbeEval(event: H3Event) {
  requireProbe(event);
  const token = Buffer.from(useRuntimeConfig(event).probeEvalToken);
  const provided = Buffer.from(getRequestHeader(event, 'x-travelflow-probe-token') ?? '');
  if (token.length < 32 || provided.length !== token.length || !timingSafeEqual(provided, token)) {
    throw createError({ statusCode: 403 });
  }
  return token.toString();
}
