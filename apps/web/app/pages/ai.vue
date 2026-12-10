<script setup lang="ts">
import { Activity, FlaskConical, LogOut, ShieldCheck } from 'lucide-vue-next';
import type { AiAccess, AiTab } from '@travelflow/shared/ai';
import { errorStatus } from '~/lib/ui';

definePageMeta({ layout: false });
if (import.meta.server) useResponseHeader('Cache-Control').value = 'no-store';
useHead({ title: 'AI 控制台' });
const route = useRoute();
const request = useRequestFetch();
const { data: access, error, refresh } = await useAsyncData('ai-console-access', () => request<AiAccess>('/api/ai/access'));
if (errorStatus(error.value) === 401) await navigateTo({ path: '/auth', query: { next: route.fullPath } });
const tabs = [
  { id: 'trace', label: 'Trace', icon: Activity },
  { id: 'eval', label: 'Eval', icon: ShieldCheck },
  { id: 'sandbox', label: '规则沙盒', icon: FlaskConical },
] as const;
const active = computed(() => tabs.find(({ id }) => id === route.query.tab)?.id
  ?? tabs.find(({ id }) => access.value?.capabilities.includes(`${id}.read`))?.id ?? 'trace');
const allowed = (id: AiTab) => access.value?.capabilities.includes(`${id}.read`) ?? false;
const signingOut = ref(false);
const logoutError = ref('');
async function logout() {
  signingOut.value = true;
  try {
    await $fetch('/api/auth/logout', { method: 'POST' });
    clearNuxtData();
    clearNuxtState('identity');
    await navigateTo('/auth');
  } catch { logoutError.value = '退出失败，请重试。'; }
  finally { signingOut.value = false; }
}
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <header class="border-b border-border bg-card">
      <div class="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <BrandMark compact />
        <div v-if="access" class="flex items-center gap-3 text-sm">
          <span>{{ access.name }}</span>
          <UiButton variant="outline" :disabled="signingOut" @click="logout"><LogOut />退出</UiButton>
        </div>
      </div>
    </header>
    <main class="mx-auto max-w-[90rem] space-y-5 px-4 py-6 sm:px-8">
      <div class="flex flex-wrap items-center gap-3">
        <h1 class="text-2xl font-bold tracking-tight">AI 控制台</h1>
        <span class="rounded-md bg-card px-2 py-1 text-xs text-muted-foreground">模拟业务数据</span>
      </div>
      <p v-if="logoutError" role="alert" class="text-sm text-[var(--risk)]">{{ logoutError }}</p>
      <UiCard v-if="error" class="grid justify-items-start gap-3 p-5">
        <h2 class="font-semibold">{{ errorStatus(error) === 403 ? '当前账号无法访问 AI 控制台' : '读取控制台权限失败' }}</h2>
        <NuxtLink v-if="errorStatus(error) === 403" class="text-sm text-primary underline" to="/auth?next=/ai">切换账号</NuxtLink>
        <UiButton v-else variant="outline" @click="refresh()">重试</UiButton>
      </UiCard>
      <template v-else-if="access">
        <nav aria-label="控制台功能" class="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
          <template v-for="tab in tabs" :key="tab.id">
            <NuxtLink v-if="allowed(tab.id)" :to="{ path: '/ai', query: { tab: tab.id } }" :aria-current="active === tab.id ? 'page' : undefined"
              class="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-muted"
              :class="active === tab.id ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'">
              <component :is="tab.icon" class="size-4" aria-hidden="true" />{{ tab.label }}
            </NuxtLink>
            <span v-else aria-disabled="true" class="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground">
              <component :is="tab.icon" class="size-4" aria-hidden="true" />{{ tab.label }} <span class="text-xs">无权限</span>
            </span>
          </template>
        </nav>
        <UiCard v-if="!allowed(active)" class="p-5"><h2 class="font-semibold">当前账号没有此功能的读取权限</h2></UiCard>
        <AiTrace v-else-if="active === 'trace'" />
        <AiSandbox v-else-if="active === 'sandbox'" :can-run="access.capabilities.includes('sandbox.run')" />
        <UiCard v-else class="p-5">
          <h2 class="font-semibold">Eval</h2>
          <p class="mt-2 text-sm text-muted-foreground">评测执行与报告将在切片 6 接入。</p>
        </UiCard>
      </template>
    </main>
  </div>
</template>
