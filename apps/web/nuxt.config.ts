import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineNuxtConfig({
  compatibilityDate: '2026-12-06',
  devtools: { enabled: false },
  telemetry: false,
  css: ['~/assets/main.css'],
  vite: { plugins: [tailwindcss()] },
  modules: [(_options, nuxt) => {
    if (!nuxt.options.dev) return;
    nuxt.hook('pages:extend', (pages) => {
      pages.push({ name: 'dev-ui-gallery', path: '/__dev/ui', file: fileURLToPath(new URL('./dev/UiGallery.vue', import.meta.url)) });
    });
  }],
  nitro: {
    preset: 'node-server',
    serverAssets: [
      { baseName: 'probe-migrations', dir: './server/probe-migrations' },
      { baseName: 'demo-migrations', dir: './server/demo-migrations' },
    ],
  },
  runtimeConfig: {
    probeEnabled: false, probeEvalToken: '', demoEnabled: false, demoTestAccounts: false, demoShowcase: false,
    demoDatabase: '.data/demo.sqlite', demoOrigin: '',
    demoAttachments: '', receiptMode: 'mock', receiptDeepseekKey: '', receiptStudioKey: '', receiptStudioWorkspace: '',
    policyMode: 'mock', policyApiKey: '', policyWorkspace: '',
    tripMode: 'live', tripApiKey: '', tripModel: 'deepseek-flash', tripBaseUrl: 'https://api.deepseek.com', tripProvider: 'deepseek',
    updatesWeatherProvider: '', updatesWeatherBaseUrl: 'https://api.open-meteo.com', updatesWeatherGeocodeUrl: 'https://geocoding-api.open-meteo.com',
    updatesFlightProvider: '', updatesFlightBaseUrl: '', updatesFlightApiKey: '',
    updatesRailProvider: '', updatesRailBaseUrl: '', updatesRailApiKey: '',
    conciergeEnabled: false, conciergeSchedulerEnabled: false,
  },
});
