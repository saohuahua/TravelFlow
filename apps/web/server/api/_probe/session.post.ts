export default defineEventHandler((event) => {
  requireProbe(event);
  issueProbeSession(event);
  return sendNoContent(event);
});
