import tailwindcss from '@tailwindcss/vite';

export default defineNuxtConfig({
  compatibilityDate: '2026-12-06',
  devtools: { enabled: false },
  telemetry: false,
  css: ['~/assets/main.css'],
  vite: { plugins: [tailwindcss()] },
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
  },
});
