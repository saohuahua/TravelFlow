<script setup lang="ts">
import { ArrowRight } from 'lucide-vue-next';
import type { IssueRef } from '@travelflow/shared/concierge';
import { money } from '~/lib/ui';

defineProps<{ issues: IssueRef[]; totalCount: number }>();
</script>

<template>
  <ul v-if="issues.length" aria-label="核票待处理项" class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background text-xs">
    <li v-for="issue in issues" :key="`${issue.code}:${issue.eventId ?? issue.attachmentId ?? issue.index}`">
      <NuxtLink
        v-if="issue.actionHref"
        :to="issue.actionHref"
        class="flex min-h-12 items-center justify-between gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/40"
      >
        <div class="min-w-0 flex-1 grid gap-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-semibold text-foreground">{{ issue.label }}</span>
            <span v-if="issue.amountFen !== undefined" class="font-mono text-muted-foreground tabular-nums">{{ money(issue.amountFen) }}</span>
          </div>
          <p v-if="issue.detail" class="text-[11px] text-muted-foreground break-words">{{ issue.detail }}</p>
        </div>
        <ArrowRight class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      </NuxtLink>
      <div v-else class="flex min-h-11 items-center justify-between gap-2 px-3 py-2">
        <span class="font-medium text-foreground">{{ issue.label }}</span>
        <span v-if="issue.amountFen !== undefined" class="font-mono text-muted-foreground tabular-nums">{{ money(issue.amountFen) }}</span>
      </div>
    </li>
    <li v-if="totalCount > issues.length" class="bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
      另有 {{ totalCount - issues.length }} 项待处理，请在凭证与预检区查看全部。
    </li>
  </ul>
</template>
