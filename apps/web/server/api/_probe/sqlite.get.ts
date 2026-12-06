export default defineEventHandler((event) => {
  requireProbeSession(event);
  return probeSqlite();
});
