import { getDemoDatabase } from '../lib/demo-runtime';
import { startConciergeScheduler, stopConciergeScheduler } from '../lib/concierge/scheduler';
import { isConciergeSchedulerEnabled } from '../lib/concierge/service';

export default defineNitroPlugin((nitro) => {
  // Default OFF (D6 boundary). Only starts when explicitly enabled via runtime config.
  if (!useRuntimeConfig().demoEnabled || !isConciergeSchedulerEnabled()) return;

  void getDemoDatabase()
    .then((db) => {
      startConciergeScheduler(db);
    })
    .catch(() => {
      console.error('TravelFlow concierge scheduler could not start');
    });

  nitro.hooks.hook('close', async () => {
    await stopConciergeScheduler();
  });
});
