<script setup lang="ts">
import { ArrowRight, BookOpen, CircleCheck, Clock, Sparkles } from 'lucide-vue-next';
import type { HomeOverview, Identity } from '@travelflow/shared/protocol';
import { money, runStatusLabel, shortDate } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '首页' });
const identity = useState<Identity | null>('identity');
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('employee-home', () => request<HomeOverview>('/api/home'));
const budgetPct = computed(() => data.value?.metrics.budgetTotalFen
  ? Math.round((data.value.metrics.budgetUsedFen / data.value.metrics.budgetTotalFen) * 100)
  : 0);
const keyAllowances = computed(() => (data.value?.allowances ?? []).slice(0, 4));
</script>

<template>
  <div class="page-width">
    <header class="mb-5 flex flex-wrap items-baseline justify-between gap-2 sm:mb-6">
      <h1 class="text-[1.75rem] font-bold tracking-tight">{{ identity?.name }}，欢迎回来</h1>
      <span v-if="identity" class="text-xs font-medium text-muted-foreground">
        {{ identity.organization }} · {{ identity.department }} · {{ identity.level }}
      </span>
    </header>

    <p v-if="error" role="alert" class="mb-4 flex flex-wrap items-center gap-3 text-sm text-[var(--risk)]">
      首页数据暂不可用。 <UiButton variant="secondary" @click="refresh()">重试</UiButton>
    </p>

    <UiCard v-if="data" as="section" aria-label="差旅核心指标" class="mb-6 grid grid-cols-2 gap-px overflow-hidden bg-border md:grid-cols-4">
      <div class="bg-card px-4 py-3.5 sm:px-5">
        <p class="text-xs text-muted-foreground">当前行程预算</p>
        <p class="mt-1 text-lg font-semibold tabular-nums">
          {{ money(data.metrics.budgetUsedFen) }}
          <span class="text-xs font-normal text-muted-foreground">/ {{ money(data.metrics.budgetTotalFen) }} ({{ budgetPct }}%)</span>
        </p>
      </div>
      <div class="bg-card px-4 py-3.5 sm:px-5">
        <p class="text-xs text-muted-foreground">项目可用余额</p>
        <p class="mt-1 text-lg font-semibold tabular-nums">
          {{ data.metrics.projectAvailableFen !== null ? money(data.metrics.projectAvailableFen) : '—' }}
        </p>
      </div>
      <div class="bg-card px-4 py-3.5 sm:px-5">
        <p class="text-xs text-muted-foreground">一线住宿上限</p>
        <p class="mt-1 text-lg font-semibold tabular-nums">
          {{ data.metrics.firstTierHotelCapFen !== null ? `${money(data.metrics.firstTierHotelCapFen)}/晚` : '—' }}
        </p>
      </div>
      <div class="bg-card px-4 py-3.5 sm:px-5">
        <p class="text-xs text-muted-foreground">待处理事项</p>
        <p class="mt-1 text-lg font-semibold tabular-nums" :class="data.metrics.pendingCount ? 'text-primary' : ''">
          {{ data.metrics.pendingCount }} 项
        </p>
      </div>
    </UiCard>

    <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6">
      <section aria-labelledby="current-trip" class="grid gap-3">
        <div class="flex items-center justify-between">
          <h2 id="current-trip" class="text-sm font-semibold text-muted-foreground">当前差旅</h2>
          <NuxtLink v-if="data?.trip" to="/trips" class="text-xs font-medium text-muted-foreground hover:text-foreground">全部行程</NuxtLink>
        </div>
        <TripSummary v-if="data?.trip" :trip="data.trip" detail />
        <UiCard v-else-if="data" class="grid min-h-36 content-center justify-items-start gap-2 p-5">
          <p class="text-sm text-muted-foreground">暂无当前行程</p>
          <UiButton as-child><NuxtLink to="/agent">开始差旅规划<ArrowRight aria-hidden="true" /></NuxtLink></UiButton>
        </UiCard>
      </section>

      <section aria-labelledby="todos" class="grid gap-3">
        <h2 id="todos" class="text-sm font-semibold text-muted-foreground">待办</h2>
        <UiCard v-if="data" class="overflow-hidden">
          <ul v-if="data.todos.length" class="divide-y divide-border text-sm">
            <li v-for="todo in data.todos" :key="todo.id">
              <NuxtLink :to="todo.to" class="flex min-h-12 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                <div class="min-w-0">
                  <p class="truncate font-medium text-foreground">{{ todo.label }}</p>
                  <p class="mt-0.5 text-xs text-muted-foreground">{{ todo.meta }}</p>
                </div>
                <ArrowRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </NuxtLink>
            </li>
          </ul>
          <div v-else class="flex min-h-[11.25rem] items-center gap-3 p-5 text-sm text-muted-foreground sm:p-6">
            <CircleCheck class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            暂无需要处理的待办
          </div>
        </UiCard>
      </section>
    </div>

    <div class="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6">
      <div class="grid gap-4">
        <div class="grid gap-3 sm:grid-cols-2">
          <UiCard as-child class="group flex min-h-[5.25rem] items-center gap-3.5 border-[#e8cfd5] bg-[#fffafb] p-4 transition-colors hover:border-primary">
            <NuxtLink :to="{ path: '/agent', query: data?.trip ? { trip: data.trip.id } : {} }">
              <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground"><Sparkles class="size-4" aria-hidden="true" /></span>
              <span class="grid gap-0.5"><strong class="text-sm font-semibold">差旅助手</strong><span class="text-xs text-muted-foreground">行程变更分析与方案比价</span></span>
              <ArrowRight class="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
          <UiCard as-child class="group flex min-h-[5.25rem] items-center gap-3.5 p-4 transition-colors hover:border-primary">
            <NuxtLink to="/ask">
              <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-muted"><BookOpen class="size-4" aria-hidden="true" /></span>
              <span class="grid gap-0.5"><strong class="text-sm font-semibold">制度问答</strong><span class="text-xs text-muted-foreground">查差旅标准与版本出处</span></span>
              <ArrowRight class="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
        </div>

        <UiCard v-if="keyAllowances.length" as="section" aria-label="本人适用标准速览" class="overflow-hidden">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <h2 class="text-xs font-semibold text-muted-foreground">本人差标速览（{{ identity?.level }}）</h2>
            <NuxtLink to="/profile" class="text-xs font-medium text-primary hover:underline">完整标准</NuxtLink>
          </div>
          <dl class="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div v-for="item in keyAllowances" :key="item.id" class="px-4 py-3">
              <dt class="text-xs text-muted-foreground">{{ item.label }}</dt>
              <dd class="mt-0.5 text-sm font-semibold tabular-nums">{{ item.limitText }}</dd>
            </div>
          </dl>
        </UiCard>
      </div>

      <section aria-labelledby="recent-sessions" class="grid gap-3">
        <div class="flex items-center justify-between">
          <h2 id="recent-sessions" class="text-sm font-semibold text-muted-foreground">近期会话</h2>
        </div>
        <UiCard class="overflow-hidden">
          <ul v-if="data?.recentSessions.length" class="divide-y divide-border text-sm">
            <li v-for="item in data.recentSessions" :key="item.id">
              <NuxtLink :to="{ path: item.kind === 'policy' ? '/ask' : '/agent', query: { session: item.id, branch: item.branchId, ...(item.latestRunId ? { run: item.latestRunId } : {}) } }"
                class="flex min-h-11 items-center justify-between gap-2 px-4 py-2.5 hover:bg-muted/50">
                <div class="min-w-0">
                  <p class="truncate font-medium">{{ item.title }}</p>
                  <p class="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{{ item.kind === 'policy' ? '制度' : '差旅' }}</span>
                    <span>·</span>
                    <span>{{ runStatusLabel(item.latestStatus) }}</span>
                    <span v-if="item.updatedAt">· {{ shortDate(item.updatedAt) }}</span>
                  </p>
                </div>
                <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </NuxtLink>
            </li>
          </ul>
          <div v-else class="flex min-h-[7.5rem] items-center gap-2.5 px-4 py-5 text-sm text-muted-foreground">
            <Clock class="size-4 shrink-0" aria-hidden="true" />
            <span>暂无历史会话记录</span>
          </div>
        </UiCard>
      </section>
    </div>
  </div>
</template>
