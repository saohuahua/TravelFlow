import { closeDemoDatabase, getDemoDatabase } from '../lib/demo-runtime';

export default defineNitroPlugin((nitro) => {
  if (!useRuntimeConfig().demoEnabled) return;
  void getDemoDatabase().catch(() => console.error('TravelFlow demo database could not start'));
  nitro.hooks.hook('close', closeDemoDatabase);
});
