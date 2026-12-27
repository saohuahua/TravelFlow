<script setup lang="ts">
import { Activity, Cpu, Database, FlaskConical, LogOut, RefreshCw, ShieldCheck, WalletCards } from 'lucide-vue-next';
import type { AiAccess, AiModelProbeChannel, AiModelsProbeReport, AiModelsReadiness, AiTab } from '@travelflow/shared/ai';
import { errorStatus } from '~/lib/ui';

definePageMeta({ layout: false });
if (import.meta.server) useResponseHeader('Cache-Control').value = 'no-store';
useHead({ title: 'AI 运行监控台' });
const route = useRoute();
const request = useRequestFetch();

const { data: access, error, refresh } = await useAsyncData('ai-console-access', () => request<AiAccess>('/api/ai/access'));
if (errorStatus(error.value) === 401) await navigateTo({ path: '/auth', query: { next: route.fullPath } });

const { data: modelsReadiness } = await useAsyncData(
  'ai-models-readiness',
  async () => (access.value ? request<AiModelsReadiness>('/api/ai/models') : null),
  { watch: [access] },
);

const showChannels = ref(false);
const probing = ref(false);
const probeReport = shallowRef<AiModelsProbeReport | null>(null);
const probeError = ref('');
const probeByChannel = computed(() => new Map<string, AiModelProbeChannel>(
  (probeReport.value?.channels ?? []).map((item) => [item.id, item]),
));

async function probeModels() {
  if (probing.value) return;
  showChannels.value = true;
  probing.value = true;
  probeError.value = '';
  try {
    probeReport.value = await $fetch<AiModelsProbeReport>('/api/ai/models/probe', { method: 'POST' });
  } catch {
    probeError.value = '模型连通性检测失败，请重试。';
  } finally {
    probing.value = false;
  }
}

const showcaseActive = ref(false);
const switchingShowcase = ref(false);
if (import.meta.client) {
  watch(
    () => access.value?.name,
    async (name) => {
      if (!name) return;
      try {
        const res = await $fetch<{ active: boolean }>('/api/demo/showcase');
        showcaseActive.value = res.active;
      } catch { /* ignore */ }
    },
    { immediate: true },
  );
}

async function toggleShowcase() {
  if (switchingShowcase.value) return;
  switchingShowcase.value = true;
  try {
    const action = showcaseActive.value ? 'reset' : 'load';
    const res = await $fetch<{ active: boolean }>('/api/demo/showcase', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { action },
    });
    showcaseActive.value = res.active;
    await refreshNuxtData();
  } finally {
    switchingShowcase.value = false;
  }
}

const tabs = [
  { id: 'trace', label: 'Trace', icon: Activity },
  { id: 'eval', label: 'Eval', icon: ShieldCheck },
  { id: 'sandbox', label: '规则沙盒', icon: FlaskConical },
] as const;
const active = computed(() => tabs.find(({ id }) => id === route.query.tab)?.id
  ?? tabs.find(({ id }) => access.value?.capabilities.includes(`${id}.read`))?.id ?? 'trace');
const allowed = (id: AiTab) => access.value?.capabilities.includes(`${id}.read`) ?? false;
const signingOut = ref(false);
import { clearAllPendingCommands } from '~/lib/pending-commands';

const logoutError = ref('');

async function logout() {
  signingOut.value = true;
  try {
    await $fetch('/api/auth/logout', { method: 'POST' });
    clearAllPendingCommands();
    clearNuxtData();
    clearNuxtState('identity');
    await navigateTo('/auth');
  } catch { logoutError.value = '退出失败，请重试。'; }
  finally { signingOut.value = false; }
}
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <header class="sticky top-0 z-10 border-b border-border bg-card">
      <div class="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
        <div class="flex items-center gap-3">
          <BrandMark compact />
          <span class="text-border">/</span>
          <span class="text-sm font-medium text-foreground">AI 运行监控台</span>
        </div>
        <div v-if="access" class="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            :disabled="switchingShowcase"
            class="hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors sm:inline-flex"
            :class="showcaseActive ? 'border-[#08785D]/40 bg-[#08785D]/10 text-[#08785D]' : 'border-border bg-background text-muted-foreground hover:bg-muted'"
            @click="toggleShowcase"
          >
            <Database class="size-3.5" aria-hidden="true" />
            <span>{{ showcaseActive ? '已加载演示数据' : '加载演示数据' }}</span>
          </button>
          <NuxtLink to="/auth?next=/home" class="hidden h-8 items-center rounded-lg border border-border px-2.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground md:inline-flex">员工工作台</NuxtLink>
          <NuxtLink to="/auth?next=/finance" class="hidden h-8 items-center gap-1 rounded-lg border border-border px-2.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground md:inline-flex">
            <WalletCards class="size-3.5" aria-hidden="true" />财务工作台
          </NuxtLink>
          <span class="rounded-md bg-muted px-2 py-1 font-medium text-foreground">{{ access.name }}</span>
          <UiButton variant="outline" class="h-8 min-h-8 px-2.5 text-xs" :disabled="signingOut" @click="logout"><LogOut class="size-3.5" />退出</UiButton>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-[90rem] space-y-5 px-4 py-6 sm:px-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span class="micro-label">运行观测 · 评测 · 规则沙盒</span>
          <div class="mt-0.5 flex flex-wrap items-center gap-3">
            <h1 class="text-2xl font-bold tracking-tight">AI 控制台</h1>
            <span class="rounded-md border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground">模拟业务数据</span>
          </div>
        </div>
        <div v-if="modelsReadiness" class="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
          <span>在线模型通道：<strong>{{ modelsReadiness.liveReadyCount }}</strong> / {{ modelsReadiness.totalChannels }}</span>
          <button
            type="button"
            :disabled="probing"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            @click="probeModels"
          >
            <RefreshCw class="size-3.5" :class="probing ? 'animate-spin' : ''" aria-hidden="true" />
            <span>{{ probing ? '检测中…' : '测试连通性' }}</span>
          </button>
        </div>
      </div>

      <p v-if="probeError" role="alert" class="text-xs text-[var(--risk)]">{{ probeError }}</p>

      <!-- 3-Channel AI Model Readiness Strip (collapsible so Trace queue sits above the fold per U13) -->
      <details v-if="modelsReadiness && access" :open="showChannels" class="overflow-hidden rounded-xl border border-border bg-card" @toggle="showChannels = ($event.target as HTMLDetailsElement).open">
        <summary class="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs font-medium text-foreground hover:bg-muted/40">
          <span class="flex items-center gap-2">
            <Cpu class="size-3.5 text-primary" aria-hidden="true" />
            <span>模型通道与环境详情</span>
            <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground tabular-nums">在线 {{ modelsReadiness.liveReadyCount }} / {{ modelsReadiness.totalChannels }}</span>
          </span>
          <span class="text-[11px] font-normal text-muted-foreground">展开查看通道配置</span>
        </summary>
        <section aria-label="模型通道状态" class="hairline-bento border-t border-border md:grid-cols-3">
          <div v-for="ch in modelsReadiness.channels" :key="ch.id" class="flex flex-col justify-between gap-2 bg-card px-4 py-3 text-xs">
            <div class="flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 font-semibold text-foreground">
                <Cpu class="size-3.5 text-primary" aria-hidden="true" />
                {{ ch.label }}
              </span>
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                :class="ch.mode === 'live' && ch.configured
                  ? 'bg-[#08785D]/10 text-[#08785D]'
                  : ch.mode === 'live'
                    ? 'bg-[var(--risk)]/10 text-[var(--risk)]'
                    : 'bg-muted text-muted-foreground'"
              >
                {{ ch.mode === 'live' && ch.configured ? '在线模型' : ch.mode === 'live' ? '缺少配置' : '本地基线' }}
              </span>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span class="font-mono text-foreground">{{ ch.provider }} · {{ ch.model }}</span>
              <span v-if="ch.missingEnvVars.length" class="font-mono text-[10px]">缺 {{ ch.missingEnvVars.join(' / ') }}</span>
            </div>
            <p class="text-[11px] text-muted-foreground">{{ ch.scopeSummary }}</p>
            <div
              v-if="probeByChannel.get(ch.id)"
              class="mt-1 rounded border px-2 py-1 text-[11px] tabular-nums"
              :class="probeByChannel.get(ch.id)!.ok
                ? 'border-[#08785D]/30 bg-[#08785D]/5 text-[#08785D]'
                : probeByChannel.get(ch.id)!.configured
                  ? 'border-[var(--risk)]/30 bg-[var(--risk)]/5 text-[var(--risk)]'
                  : 'border-border bg-muted/40 text-muted-foreground'"
            >
              {{ probeByChannel.get(ch.id)!.message }}
            </div>
          </div>
        </section>
      </details>

      <p v-if="logoutError" role="alert" class="text-sm text-[var(--risk)]">{{ logoutError }}</p>
      <UiCard v-if="error" class="grid justify-items-start gap-3 p-5">
        <h2 class="font-semibold">{{ errorStatus(error) === 403 ? '当前账号无法访问 AI 控制台' : '读取控制台权限失败' }}</h2>
        <NuxtLink v-if="errorStatus(error) === 403" class="text-sm text-primary underline" to="/auth?next=/ai">切换账号</NuxtLink>
        <UiButton v-else variant="outline" @click="refresh()">重试</UiButton>
      </UiCard>

      <template v-else-if="access">
        <nav aria-label="控制台功能" class="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
          <template v-for="tab in tabs" :key="tab.id">
            <NuxtLink
              v-if="allowed(tab.id)"
              :to="{ path: '/ai', query: { tab: tab.id } }"
              :aria-current="active === tab.id ? 'page' : undefined"
              class="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-muted"
              :class="active === tab.id ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'"
            >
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
        <AiEval v-else :can-run="access.capabilities.includes('eval.run')" />
      </template>
    </main>
  </div>
</template>
