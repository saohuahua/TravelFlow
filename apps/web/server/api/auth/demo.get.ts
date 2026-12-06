import { publicDemoAccount } from '../../lib/demo-db';
import { api } from '../../lib/demo-http';

export default api((event) => ({ accounts: useRuntimeConfig(event).demoEnabled ? [publicDemoAccount] : [] }));
