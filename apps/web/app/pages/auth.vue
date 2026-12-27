<script setup lang="ts">
import { ArrowRight, Building2, MessageCircle } from 'lucide-vue-next';
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui';

definePageMeta({ layout: false });
useHead({ title: '登录' });
const route = useRoute();
const request = useRequestFetch();
const { data, error: loadError, refresh } = await useAsyncData('login-methods', () =>
  request<{ accounts: { id: string; name: string; organization: string }[]; demoEnabled?: boolean }>('/api/auth/demo'));
const pending = ref(false);
const hydrated = ref(false);
onMounted(() => { hydrated.value = true; });
const error = ref('');

function roleHint(accountId: string) {
  if (accountId === 'test-finance') return '财务稽核 · 授权项目预算池、变更审批与报销三栏核对';
  if (accountId === 'test-ai-trace') return 'Trace 只读 · 仅查看脱敏调用轨迹，无 Eval 与沙盒运行权限';
  if (accountId.startsWith('test-ai-')) return 'AI 工程管理员 · 脱敏调用轨迹、评测运行与规则沙盒';
  return '员工本人 · 本人行程、差旅助手、工具中心与报销';
}

function returnPath(accountId: string) {
  const finance = accountId === 'test-finance';
  const engineer = accountId.startsWith('test-ai-');
  const defaultPath = engineer ? '/ai' : finance ? '/finance' : '/home';
  const target = route.query.next;
  if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//')) return defaultPath;
  const url = new URL(target, 'https://workstation.invalid');
  if (url.origin !== 'https://workstation.invalid') return defaultPath;
  const allowed = engineer ? url.pathname === '/ai' : finance ? (/^\/finance(?:\/cases\/[\w-]+)?$/.test(url.pathname) || ['/settings', '/approvals'].includes(url.pathname))
    : ['/home', '/agent', '/ask', '/trips', '/profile', '/policies', '/tools', '/approvals'].includes(url.pathname) || /^\/trips\/[\w-]+$/.test(url.pathname);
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
      <TooltipProvider v-if="data?.accounts.length || loadError" :delay-duration="200">
        <div class="mt-5 grid gap-2 border-t border-border pt-5">
          <TooltipRoot v-for="account in data?.accounts" :key="account.id">
            <TooltipTrigger as-child>
              <UiButton :disabled="!hydrated || pending" @click="signIn(account.id)">
                {{ pending ? '正在登录' : `以 ${account.name} 登录演示` }}<ArrowRight aria-hidden="true" />
              </UiButton>
            </TooltipTrigger>
            <TooltipPortal>
              <TooltipContent side="right" :side-offset="8" class="z-50 max-w-64 rounded-lg border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md">
                {{ roleHint(account.id) }}
              </TooltipContent>
            </TooltipPortal>
          </TooltipRoot>
          <UiButton v-if="loadError" variant="outline" @click="refresh()">重试读取登录方式</UiButton>
          <p v-if="error" class="text-sm text-[var(--risk)]" role="alert">{{ error }}</p>
        </div>
      </TooltipProvider>
      <p v-else class="mt-5 border-t border-border pt-5 text-xs text-muted-foreground">请通过企业统一授权入口登录。</p>
    </UiCard>
  </main>
</template>
