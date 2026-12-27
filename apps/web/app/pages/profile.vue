<script setup lang="ts">
import { ArrowRight, ArrowUpRight, LogOut } from 'lucide-vue-next';
import { SwitchRoot, SwitchThumb, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { EmployeeAllowances } from '@travelflow/shared/policy';
import type { Identity, SessionSummary } from '@travelflow/shared/protocol';
import { runStatusLabel, shortDate } from '~/lib/ui';
import { clearAllPendingCommands, pendingScope } from '~/lib/pending-commands';

definePageMeta({ middleware: 'employee' });
useHead({ title: '个人中心' });
const identity = useState<Identity | null>('identity');
const request = useRequestFetch();
const route = useRoute();
const router = useRouter();
const tab = ref<'info' | 'trips'>(route.query.tab === 'trips' ? 'trips' : 'info');
const section = ref<'records' | 'plans'>(route.query.section === 'plans' ? 'plans' : 'records');
watch(() => route.query.tab, (value) => { tab.value = value === 'trips' ? 'trips' : 'info'; });
watch(() => route.query.section, (value) => { section.value = value === 'plans' ? 'plans' : 'records'; });

function selectTab(next: 'info' | 'trips') {
  tab.value = next;
  const query = { ...route.query };
  if (next === 'trips') query.tab = 'trips';
  else { delete query.tab; delete query.section; delete query.plan; }
  void router.push({ query });
}

function selectSection(next: 'records' | 'plans') {
  section.value = next;
  const query: Record<string, string | string[] | null | undefined> = { ...route.query, tab: 'trips' };
  if (next === 'plans') query.section = 'plans';
  else { delete query.section; delete query.plan; }
  void router.push({ query });
}
const { data: allowances } = await useAsyncData('me-allowances', () => request<EmployeeAllowances>('/api/me/allowances'));
const { data: recentSessions } = await useAsyncData('me-recent-sessions', async () => {
  const [travel, policy] = await Promise.all([
    request<SessionSummary[]>('/api/sessions?kind=travel'),
    request<SessionSummary[]>('/api/sessions?kind=policy'),
  ]);
  return [...travel, ...policy].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')).slice(0, 5);
});
const busy = ref(false);
const message = ref('');

async function save(compact: boolean) {
  if (busy.value || !identity.value) return;
  busy.value = true;
  message.value = '';
  try {
    const data = await $fetch<{ compact: boolean }>('/api/me/preferences', {
      method: 'PATCH', body: { compact }, headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    identity.value = { ...identity.value, compact: data.compact };
    message.value = '偏好已保存';
  } catch { message.value = '保存失败，请重试'; }
  finally { busy.value = false; }
}

async function signOut() {
  if (busy.value) return;
  busy.value = true;
  try {
    await $fetch('/api/auth/logout', { method: 'POST' });
    clearAllPendingCommands(pendingScope(identity.value?.tenantId, identity.value?.actorId));
    identity.value = null;
    clearNuxtData();
    await navigateTo('/auth', { replace: true });
  } catch { message.value = '退出失败，请重试'; }
  finally { busy.value = false; }
}
</script>

<template>
  <div class="page-width">
    <h1 class="mb-4 text-[1.75rem] font-bold tracking-tight">个人中心</h1>
    <TabsRoot :model-value="tab" class="mb-5" @update:model-value="selectTab($event as 'info' | 'trips')">
      <TabsList class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-sm font-medium" aria-label="个人中心分区">
        <TabsTrigger value="info" class="rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">个人资料</TabsTrigger>
        <TabsTrigger value="trips" class="rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">我的差旅</TabsTrigger>
      </TabsList>
    </TabsRoot>
    <div v-if="identity" class="grid items-start gap-5" :class="tab === 'info' ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] lg:gap-6' : ''">
      <div v-if="tab === 'info'" class="grid gap-4">
        <UiCard class="p-5 sm:p-6">
          <div class="flex items-center gap-3">
            <div class="grid size-11 shrink-0 place-items-center rounded-full border border-border bg-muted font-semibold text-foreground">{{ identity.name[0] }}</div>
            <div class="min-w-0">
              <h2 class="text-lg font-semibold">{{ identity.name }}</h2>
              <p class="text-sm text-muted-foreground">{{ identity.organization }}</p>
            </div>
          </div>
          <dl class="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 text-sm">
            <div><dt class="text-xs text-muted-foreground">部门</dt><dd class="mt-1 font-medium">{{ identity.department }}</dd></div>
            <div><dt class="text-xs text-muted-foreground">职级</dt><dd class="mt-1 font-medium">{{ identity.level }}</dd></div>
          </dl>
        </UiCard>

        <UiCard class="divide-y divide-border overflow-hidden">
          <div class="flex min-h-14 items-center justify-between px-4 text-sm font-medium">
            <label for="compact-preference">紧凑显示</label>
            <SwitchRoot id="compact-preference" class="relative h-11 w-12 shrink-0 rounded-full before:absolute before:inset-x-0 before:top-[0.625rem] before:h-6 before:rounded-full before:bg-border data-[state=checked]:before:bg-primary"
              :model-value="identity.compact" :disabled="busy" @update:model-value="save">
              <SwitchThumb class="absolute top-[0.8125rem] left-[0.1875rem] size-[1.125rem] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-6" />
            </SwitchRoot>
          </div>
          <button type="button" class="flex min-h-12 w-full items-center justify-between px-4 text-sm font-medium hover:bg-muted/50" @click="selectTab('trips')">
            我的差旅<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
          </button>
          <NuxtLink to="/tools" class="flex min-h-12 items-center justify-between px-4 text-sm font-medium hover:bg-muted/50">
            工具中心<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
          </NuxtLink>
          <NuxtLink to="/policies" class="flex min-h-12 items-center justify-between px-4 text-sm font-medium hover:bg-muted/50">
            完整制度库<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
          </NuxtLink>
        </UiCard>

        <p v-if="message" class="text-sm text-muted-foreground" role="status">{{ message }}</p>
        <UiButton variant="outline" class="justify-self-start" :disabled="busy" @click="signOut"><LogOut aria-hidden="true" />退出登录</UiButton>
      </div>

      <div class="grid min-w-0 gap-5">
        <template v-if="tab === 'info'">
        <UiCard as="section" aria-labelledby="my-allowances-heading" class="overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
            <h2 id="my-allowances-heading" class="text-sm font-semibold">我的差标</h2>
            <span v-if="allowances" class="text-xs text-muted-foreground">
              {{ allowances.department }} · {{ allowances.level }} · {{ allowances.effectiveDate }}
            </span>
          </div>
          <div v-if="allowances?.items.length" class="overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead class="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th class="px-5 py-2.5 font-medium" scope="col">类目</th>
                  <th class="px-5 py-2.5 font-medium" scope="col">适用标准</th>
                  <th class="px-5 py-2.5 text-right font-medium" scope="col">制度出处</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="item in allowances.items" :key="item.id">
                  <th class="px-5 py-3 font-medium" scope="row">
                    <span>{{ item.label }}</span>
                    <span v-if="item.departmentSpecific" class="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">部门特则</span>
                  </th>
                  <td class="px-5 py-3 font-semibold tabular-nums">{{ item.limitText }}</td>
                  <td class="px-5 py-3 text-right">
                    <NuxtLink :to="{ path: '/policies', query: { version: item.source.versionId, anchor: item.source.anchorId } }"
                      class="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                      {{ item.basis }}<ArrowUpRight class="size-3" aria-hidden="true" />
                    </NuxtLink>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="px-5 py-4 text-sm text-muted-foreground">当前账号暂无匹配的差旅标准。</p>
        </UiCard>

        <UiCard as="section" aria-labelledby="my-sessions-heading" class="overflow-hidden">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-5 py-3">
            <h2 id="my-sessions-heading" class="text-sm font-semibold">近期会话</h2>
            <NuxtLink to="/trips" class="text-xs font-medium text-primary hover:underline">差旅助手</NuxtLink>
          </div>
          <ul v-if="recentSessions?.length" class="divide-y divide-border text-sm">
            <li v-for="item in recentSessions" :key="item.id">
              <NuxtLink :to="{ path: item.kind === 'policy' ? '/ask' : '/trips', query: { session: item.id, branch: item.branchId, ...(item.latestRunId ? { run: item.latestRunId } : {}) } }"
                class="flex min-h-11 items-center justify-between gap-2 px-5 py-2.5 hover:bg-muted/50">
                <div class="min-w-0">
                  <p class="truncate font-medium">{{ item.title }}</p>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    {{ item.kind === 'policy' ? '制度问答' : '差旅助手' }} · {{ runStatusLabel(item.latestStatus) }}
                    <span v-if="item.updatedAt">· {{ shortDate(item.updatedAt) }}</span>
                  </p>
                </div>
                <ArrowUpRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </NuxtLink>
            </li>
          </ul>
          <p v-else class="px-5 py-4 text-sm text-muted-foreground">暂无近期对话记录。</p>
        </UiCard>
        </template>
        <template v-else>
          <TabsRoot :model-value="section" @update:model-value="selectSection($event as 'records' | 'plans')">
            <TabsList class="inline-flex w-fit rounded-lg border border-border bg-muted/40 p-0.5 text-sm font-medium" aria-label="我的差旅分区">
              <TabsTrigger value="records" class="rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">行程与凭证</TabsTrigger>
              <TabsTrigger value="plans" class="rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">规划草稿</TabsTrigger>
            </TabsList>
          </TabsRoot>
          <TripLedger v-if="section === 'records'" />
          <PlanPlansPanel v-else />
        </template>
      </div>
    </div>
  </div>
</template>
