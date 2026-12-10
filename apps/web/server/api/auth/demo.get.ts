import { demoAiAccounts, demoFinanceAccount, publicDemoAccount } from '../../lib/demo-db';
import { api } from '../../lib/demo-http';

export default api((event) => {
  const config = useRuntimeConfig(event);
  return { accounts: config.demoEnabled ? [publicDemoAccount, ...(config.demoTestAccounts ? [demoFinanceAccount, ...demoAiAccounts] : [])] : [] };
});
