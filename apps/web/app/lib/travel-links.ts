const MAX_ID_LENGTH = 160;

/** Accepts only a single, trimmed in-site identifier. Arrays, objects and oversized values are dropped. */
export function travelId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  if (!id || id.length > MAX_ID_LENGTH) return undefined;
  return id;
}

/**
 * The only supported way to hand a query string to the travel assistant.
 * A session needs its stored branch; run is optional. Without a session the
 * parameters point at one explicit trip, never at an implicit "first row".
 */
export function travelQuery(input: Record<string, unknown>): Record<string, string> {
  const session = travelId(input.session);
  if (session) {
    const query: Record<string, string> = { session };
    const branch = travelId(input.branch);
    if (branch) query.branch = branch;
    const run = travelId(input.run);
    if (run) query.run = run;
    return query;
  }
  const trip = travelId(input.trip);
  return trip ? { trip } : {};
}
