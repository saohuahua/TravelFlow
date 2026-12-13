<script setup lang="ts">
import { ArrowRight, Building2, MessageCircle } from 'lucide-vue-next';

definePageMeta({ layout: false });
useHead({ title: '登录' });
const route = useRoute();
const request = useRequestFetch();
const { data, error: loadError, refresh } = await useAsyncData('login-methods', () =>
  request<{ accounts: { id: string; name: string; organization: string }[] }>('/api/auth/demo'));
const pending = ref(false);
const hydrated = ref(false);
onMounted(() => { hydrated.value = true; });
const error = ref('');

function returnPath(accountId: string) {
  const finance = accountId === 'test-finance';
  const engineer = accountId.startsWith('test-ai-');
  const defaultPath = engineer ? '/ai' : finance ? '/finance' : '/home';
  const target = route.query.next;
  if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//')) return defaultPath;
  const url = new URL(target, 'https://workstation.invalid');
  if (url.origin !== 'https://workstation.invalid') return defaultPath;
  const allowed = engineer ? url.pathname === '/ai' : finance ? /^\/finance(?:\/cases\/[\w-]+)?$/.test(url.pathname)
    : ['/home', '/agent', '/ask', '/trips', '/profile', '/policies'].includes(url.pathname) || /^\/trips\/[\w-]+$/.test(url.pathname);
  if (!allowed) return defaultPath;
  return `${url.pathname}${url.search}`;
}

async function signIn(accountId: string) {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    await $fetch('/api/auth/demo', { method: 'POST', body: { accountId } });
    clearNuxtData();
    clearNuxtState('identity');
    await navigateTo(returnPath(accountId), { replace: true });
  } catch { error.value = '无法登录，请重试。'; }
  finally { pending.value = false; }
}
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-muted px-5 py-10">
    <UiCard class="w-full max-w-md px-6 py-8 sm:px-9 sm:py-10">
      <BrandMark compact />
      <h1 class="mt-5 text-[1.75rem] font-bold tracking-tight">TravelFlow</h1>
      <p class="mt-1.5 text-sm text-muted-foreground">企业差旅工作台</p>
      <div class="mt-7 grid gap-2.5">
        <div class="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm text-muted-foreground" aria-disabled="true">
          <MessageCircle class="size-4" aria-hidden="true" />企业微信<span class="ml-auto text-xs">未配置</span>
        </div>
        <div class="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm text-muted-foreground" aria-disabled="true">
          <Building2 class="size-4" aria-hidden="true" />飞书<span class="ml-auto text-xs">未配置</span>
        </div>
      </div>
      <div class="mt-5 grid gap-2 border-t border-border pt-5">
        <UiButton v-for="account in data?.accounts" :key="account.id" :disabled="!hydrated || pending" @click="signIn(account.id)">
          {{ pending ? '正在登录' : `以 ${account.name} 登录演示` }}<ArrowRight aria-hidden="true" />
        </UiButton>
        <UiButton v-if="loadError" variant="outline" @click="refresh()">重试读取登录方式</UiButton>
        <p v-else-if="!data?.accounts.length" class="text-sm text-muted-foreground">当前未启用演示登录</p>
        <p v-if="error" class="text-sm text-[var(--risk)]" role="alert">{{ error }}</p>
      </div>
    </UiCard>
  </main>
</template>
