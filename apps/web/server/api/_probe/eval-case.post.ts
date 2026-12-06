export default defineEventHandler(async (event) => {
  requireProbeEval(event);
  const { caseId } = await readBody(event) ?? {};
  if (caseId !== 'duplicate-confirmation' && caseId !== 'preview-only') {
    throw createError({ statusCode: 400 });
  }
  return withProbeDatabase((db) => {
    const initialWrites = readProbeCommands(db)?.writes;
    const amountFen = caseId === 'duplicate-confirmation' ? 380000 : 346000;
    if (caseId === 'duplicate-confirmation') {
      recordProbeCommand(db, 'fixture-confirmation', amountFen);
      recordProbeCommand(db, 'fixture-confirmation', amountFen);
    }
    return { mode: 'mock', amountFen, initialWrites, writes: readProbeCommands(db)?.writes };
  });
});
