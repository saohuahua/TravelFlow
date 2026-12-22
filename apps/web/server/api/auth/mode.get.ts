import { api } from '../../lib/demo-http';

export default api((event) => {
  const config = useRuntimeConfig(event);
  return {
    demoEnabled: Boolean(config.demoEnabled),
    demoTestAccounts: Boolean(config.demoTestAccounts),
    showcaseEnabled: Boolean(config.demoEnabled && config.demoShowcase),
  };
});
