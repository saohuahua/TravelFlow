export default defineNuxtConfig({
  compatibilityDate: '2026-12-06',
  devtools: { enabled: false },
  telemetry: false,
  nitro: {
    preset: 'node-server',
    serverAssets: [{ baseName: 'probe-migrations', dir: './server/probe-migrations' }],
  },
  runtimeConfig: { probeEnabled: false, probeEvalToken: '' },
});
