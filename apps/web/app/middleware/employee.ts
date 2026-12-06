import type { Identity } from '@travelflow/shared/protocol';
import { errorStatus } from '~/lib/ui';

export default defineNuxtRouteMiddleware(async (to) => {
  const identity = useState<Identity | null>('identity', () => null);
  const request = useRequestFetch();
  try {
    identity.value = await request<Identity>('/api/me');
  } catch (cause) {
    identity.value = null;
    if (errorStatus(cause) !== 401 && errorStatus(cause) !== 403) throw cause;
    return navigateTo({ path: '/auth', query: { next: to.fullPath } });
  }
});
