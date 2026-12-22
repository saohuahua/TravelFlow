<script setup lang="ts">
import type { PlanExportFormat, PlanExportView, StoredPlan } from '@travelflow/shared/plan';
import { errorPayload } from '~/lib/ui';

const props = defineProps<{ plan: StoredPlan; dirty?: boolean; savePending?: () => Promise<boolean> }>();

const formatOptions: { value: PlanExportFormat; label: string }[] = [
  { value: 'pdf', label: 'PDF' }, { value: 'docx', label: 'Word (.docx)' }, { value: 'ics', label: '日历 (.ics)' },
];
type PreviewResponse = { format: PlanExportFormat; version: number; previewHash: string; view: PlanExportView; effective?: number; skipped?: number };

const format = ref<PlanExportFormat>('pdf');
const includeNotes = ref(false);
const view = ref<PlanExportView | null>(null);
const previewHash = ref('');
const icsCounts = ref<{ effective: number; skipped: number } | null>(null);
const loading = ref(false);
const exporting = ref(false);
const error = ref('');

watch([format, includeNotes, () => props.plan.version], () => { view.value = null; previewHash.value = ''; icsCounts.value = null; });

function requestBody() {
  return { expectedVersion: props.plan.version, format: format.value, includeFields: includeNotes.value ? ['notes'] : [] };
}

async function loadPreview() {
  loading.value = true;
  error.value = '';
  try {
    if (props.dirty && props.savePending) {
      const saved = await props.savePending();
      if (!saved) { error.value = '请先处理当前未保存修改或版本冲突后再预览'; return; }
    }
    const result = await $fetch<PreviewResponse>(`/api/plans/${props.plan.id}/preview`, { method: 'POST', body: requestBody() });
    view.value = result.view;
    previewHash.value = result.previewHash;
    icsCounts.value = result.format === 'ics' ? { effective: result.effective ?? 0, skipped: result.skipped ?? 0 } : null;
  } catch (cause) {
    error.value = (errorPayload(cause) as { message?: string })?.message ?? '无法生成预览，请重试';
  } finally {
    loading.value = false;
  }
}

async function exportFile() {
  if (!view.value || !previewHash.value) await loadPreview();
  if (!view.value || !previewHash.value) return;
  exporting.value = true;
  error.value = '';
  try {
    const blob = await $fetch<Blob>(`/api/plans/${props.plan.id}/export`, {
      method: 'POST',
      responseType: 'blob',
      body: { ...requestBody(), previewHash: previewHash.value },
    });
    const url = URL.createObjectURL(blob);
    const name = `出行规划-${props.plan.startDate ?? view.value.exportedAt.slice(0, 10)}-v${props.plan.version}.${format.value}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) {
    const payload = errorPayload(cause) as { code?: string; message?: string };
    error.value = payload?.code === 'EXPORT_STALE' ? '内容已变化，请重新预览后再导出' : payload?.message ?? '导出未完成，请重试';
    view.value = null;
    previewHash.value = '';
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <section class="grid gap-2 rounded-xl border border-border bg-background p-3" aria-label="规划预览与导出">
    <h4 class="text-sm font-semibold">预览与导出</h4>
    <p class="text-xs text-muted-foreground">导出为草稿快照，不代表正式行程或已提交申请。</p>
    <div class="flex flex-wrap items-end gap-2">
      <UiChoice label="导出格式" :options="formatOptions" v-model="format" />
      <label class="flex min-h-9 items-center gap-1.5 text-xs">
        <input v-model="includeNotes" type="checkbox" class="size-4 accent-[var(--primary)]" />包含个人备注
      </label>
      <UiButton size="sm" variant="outline" :disabled="loading" @click="loadPreview">{{ loading ? '生成中…' : '生成预览' }}</UiButton>
      <UiButton size="sm" :disabled="exporting || loading" @click="exportFile">{{ exporting ? '导出中…' : '导出文件' }}</UiButton>
    </div>
    <p v-if="error" role="alert" class="text-xs text-[var(--risk)]">{{ error }}</p>
    <div v-if="view" class="grid gap-2 rounded-lg border border-border/70 bg-muted/40 p-3 text-sm">
      <header class="flex flex-wrap items-center gap-2">
        <span class="rounded-full bg-background px-2 py-0.5 text-xs">{{ view.watermark }}</span>
        <h5 class="font-semibold">{{ view.title }}</h5>
        <span class="text-xs text-muted-foreground">v{{ view.version }} · {{ view.exportedAt }}</span>
      </header>
      <p class="text-xs text-muted-foreground">{{ [view.city, view.startDate && view.endDate ? `${view.startDate} 至 ${view.endDate}` : view.startDate ?? '日期待定'].filter(Boolean).join(' · ') }}</p>
      <p v-if="icsCounts" class="text-xs text-muted-foreground">日历可导出 {{ icsCounts.effective }} 项，跳过 {{ icsCounts.skipped }} 项（无确定日期）。</p>
      <ul class="grid gap-1.5">
        <li v-for="day in view.days" :key="day.day">
          <p class="text-xs font-medium text-muted-foreground">{{ day.label }}</p>
          <ul class="ml-3 list-disc">
            <li v-for="(item, index) in day.items" :key="index" class="text-xs">{{ item.time }} {{ item.title }}<span v-if="item.place"> · {{ item.place }}</span><span v-if="item.note"> · {{ item.note }}</span></li>
          </ul>
        </li>
      </ul>
      <p v-if="view.pending.length" class="text-xs">待确认：{{ view.pending.join('；') }}</p>
      <p class="text-xs text-muted-foreground">{{ view.checks.filter(check => !check.done).length }} 项准备事项未完成 · 已包含字段：{{ view.includedFields.length ? view.includedFields.join('、') : '仅默认字段' }}</p>
    </div>
  </section>
</template>
