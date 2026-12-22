<script setup lang="ts">
import type { PolicyDocument } from '@travelflow/shared/policy';
import { money } from '~/lib/ui';

const props = defineProps<{ document: PolicyDocument; anchor?: string; showMarkdown?: boolean; highlightLevel?: string }>();
const prose = computed(() => props.document.sections.filter(({ cell }) => !cell));
const rows = computed(() => props.document.sections.flatMap((section) => section.cell ? [{ ...section, cell: section.cell }] : []));
const focused = computed(() => props.anchor ? props.document.sections.find(({ anchorId }) => anchorId === props.anchor) : undefined);
const root = useTemplateRef('document-root');

function matchesLevel(levelLabel: string) {
  return Boolean(props.highlightLevel && levelLabel.includes(props.highlightLevel));
}

function reveal() {
  const anchor = props.anchor;
  if (!anchor || !root.value) return;
  const element = [...root.value.querySelectorAll<HTMLElement>('[data-anchor]')].find((item) => item.dataset.anchor === anchor);
  element?.scrollIntoView({ block: 'nearest' });
}

onMounted(reveal);
watch(() => [props.document.versionId, props.anchor], reveal, { flush: 'post' });
</script>

<template>
  <article ref="document-root" class="min-w-0">
    <header class="border-b border-border pb-4">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 class="text-lg font-semibold">{{ document.title }}</h2>
        <span class="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{{ document.versionLabel }}</span>
        <span v-if="document.departmentScoped" class="rounded-md border border-border px-2 py-0.5 text-xs font-medium text-foreground">部门特则</span>
      </div>
      <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
        {{ document.effectiveFrom }} 生效<span v-if="document.effectiveTo"> · {{ document.effectiveTo }} 起失效</span>
      </p>
    </header>
    <p v-if="anchor && !focused" role="status" class="mt-4 text-sm text-muted-foreground">此版本没有对应的制度锚点。</p>
    <section v-for="section in prose" :key="section.anchorId" :data-anchor="section.anchorId"
      class="mt-3 rounded-xl border p-3" :class="anchor === section.anchorId ? 'border-primary/50 bg-[var(--coral-soft)]' : 'border-transparent'">
      <h3 class="text-sm font-semibold">{{ section.title }}</h3>
      <p class="mt-1.5 text-sm leading-relaxed">{{ section.text }}</p>
    </section>
    <div v-if="rows.length" class="mt-4 max-w-full overflow-x-auto rounded-xl border border-border">
      <table class="w-full text-left text-sm">
        <caption class="sr-only">住宿标准矩阵</caption>
        <thead class="bg-muted text-xs text-muted-foreground">
          <tr><th class="px-3 py-2.5" scope="col">职级</th><th class="px-3 py-2.5" scope="col">城市</th><th class="px-3 py-2.5 text-right" scope="col">每晚限额</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.anchorId" :data-anchor="row.anchorId" :aria-current="row.anchorId === anchor ? 'true' : undefined"
            class="border-t border-border" :class="row.anchorId === anchor ? 'bg-[var(--coral-soft)]' : matchesLevel(row.cell.levelLabel) ? 'bg-muted/35' : ''">
            <th class="px-3 py-2.5 font-medium" scope="row">{{ row.cell.levelLabel }}</th>
            <td class="px-3 py-2.5">{{ row.cell.cityLabel }}</td>
            <td class="px-3 py-2.5 text-right font-semibold tabular-nums" :class="row.anchorId === anchor ? 'text-primary' : ''">
              {{ money(row.cell.amountFen) }}
              <span v-if="matchesLevel(row.cell.levelLabel)" class="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">本人职级</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="focused?.cell" class="mt-3 text-sm leading-relaxed">{{ focused.text }}</p>
    <details v-if="showMarkdown" class="mt-5 rounded-xl border border-border text-sm">
      <summary class="cursor-pointer px-3 py-3 font-medium">查看 Markdown 原文</summary>
      <pre class="max-w-full overflow-x-auto border-t border-border bg-muted p-3 text-xs whitespace-pre-wrap">{{ document.markdown }}</pre>
    </details>
  </article>
</template>
