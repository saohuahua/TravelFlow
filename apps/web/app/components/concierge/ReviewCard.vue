<script setup lang="ts">
import { ArrowRight, CalendarClock } from 'lucide-vue-next';
import type { FollowUpPreview, ReviewCard } from '@travelflow/shared/concierge';
import { money } from '~/lib/ui';

const props = defineProps<{
  card: ReviewCard;
  followUpPreview?: FollowUpPreview;
  readonly?: boolean;
}>();

const emit = defineEmits<{ navigate: [href: string] }>();

const toneClass = computed(() => {
  if (props.card.reason === 'returned' || props.card.reason === 'resolve_evidence') {
    return { badge: 'bg-[var(--risk-soft)] text-[var(--risk)]', border: 'border-[var(--risk)]/30', label: props.card.reason === 'returned' ? '财务退回' : '待补材料' };
  }
  if (props.card.reason === 'approved') {
    return { badge: 'bg-[var(--success-soft)] text-[var(--success)]', border: 'border-[var(--success)]/30', label: '审批通过' };
  }
  if (props.card.reason === 'preview' || props.card.reason === 'review_draft') {
    return { badge: 'bg-[var(--success-soft)] text-[var(--success)]', border: 'border-border', label: props.card.reason === 'preview' ? '可预览报销' : '待提交草稿' };
  }
  if (props.card.reason === 'confirm_expense' || props.card.reason === 'awaiting_review' || props.card.reason === 'processing' || props.card.reason === 'confirm_existing') {
    return { badge: 'bg-[var(--pending-soft)] text-[var(--pending)]', border: 'border-border', label: '办理中' };
  }
  return { badge: 'bg-muted text-muted-foreground', border: 'border-border', label: '核票状态' };
});

const preview = computed(() => props.followUpPreview ?? props.card.followUpPreview);
</script>

<template>
  <UiCard as="section" aria-label="核票与报销状态" class="grid gap-3 p-4 text-sm" :class="toneClass.border">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 flex-1 grid gap-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="toneClass.badge">{{ toneClass.label }}</span>
          <span class="text-xs text-muted-foreground truncate">{{ card.tripTitle }}</span>
        </div>
        <h3 class="text-sm font-semibold text-foreground">{{ card.headline }}</h3>
        <p class="text-xs text-muted-foreground break-words">{{ card.summary }}</p>
      </div>
      <div v-if="card.confirmedTotalFen !== undefined && (card.previewReady || card.confirmedTotalFen > 0)" class="shrink-0 text-right tabular-nums">
        <span class="block text-[10px] text-muted-foreground">已确认可报</span>
        <strong class="text-sm font-bold text-foreground">{{ money(card.confirmedTotalFen) }}</strong>
      </div>
    </div>

    <ConciergeIssueList v-if="card.issues.length" :issues="card.issues" :total-count="card.issueCount" />

    <!-- Honest follow-up preview (D6 disabled: read-only preview, no background task created) -->
    <section v-if="preview" aria-label="跟进预览" class="grid gap-1.5 rounded-lg border border-dashed border-[var(--coral-border)] bg-[var(--coral-surface)] p-3 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="inline-flex items-center gap-1.5 font-semibold text-primary">
          <CalendarClock class="size-3.5" aria-hidden="true" />返程核票跟进预览
        </span>
        <span class="rounded bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground border border-border">预览 · 未开启后台任务</span>
      </div>
      <p class="text-foreground">{{ preview.scopeSummary }}</p>
      <p class="text-muted-foreground tabular-nums">计划检查时间：{{ preview.plannedCheckAt.slice(0, 10) }} 09:00（北京时间）</p>
      <p class="text-[11px] text-muted-foreground">{{ preview.stopHint }}</p>
    </section>

    <div v-if="card.primaryAction.href && !readonly" class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
      <UiButton as-child size="sm" class="min-h-10">
        <NuxtLink :to="card.primaryAction.href" @click="emit('navigate', card.primaryAction.href)">
          {{ card.primaryAction.label }}<ArrowRight class="size-3.5" aria-hidden="true" />
        </NuxtLink>
      </UiButton>
      <span v-if="card.draftChangedSinceSave" class="text-[11px] font-medium text-[var(--pending)]">
        凭证有更新，请核对后再提交
      </span>
      <span v-else-if="card.previewReady" class="text-[11px] text-muted-foreground">
        保存草稿与送审在原报销区确认
      </span>
    </div>
  </UiCard>
</template>
