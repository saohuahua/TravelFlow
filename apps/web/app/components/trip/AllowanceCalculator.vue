<script setup lang="ts">
import type { AllowanceBreakdown } from '@travelflow/shared/receipt';
import { errorPayload, money } from '~/lib/ui';

const props = defineProps<{ tripId: string; startDate: string; endDate: string; initial?: AllowanceBreakdown | null; defaultDailyRateFen?: number; locked?: boolean }>();
const emit = defineEmits<{ saved: [breakdown: AllowanceBreakdown] }>();

const startDatePart = ref((props.initial?.startAt ?? `${props.startDate}T09:00`).slice(0, 10));
const startTimePart = ref((props.initial?.startAt ?? `${props.startDate}T09:00`).slice(11, 16) || '09:00');
const endDatePart = ref((props.initial?.endAt ?? `${props.endDate}T18:00`).slice(0, 10));
const endTimePart = ref((props.initial?.endAt ?? `${props.endDate}T18:00`).slice(11, 16) || '18:00');
const startAt = computed(() => `${startDatePart.value}T${startTimePart.value || '09:00'}`);
const endAt = computed(() => `${endDatePart.value}T${endTimePart.value || '18:00'}`);
const dailyRateYuan = ref(String(((props.initial?.dailyRateFen ?? props.defaultDailyRateFen ?? 10_000) / 100).toFixed(0)));
const hostedDates = ref<Record<string, { breakfast: boolean; lunch: boolean; dinner: boolean }>>({});
const busy = ref(false);
const failure = ref('');
const result = ref<AllowanceBreakdown | null>(props.initial ?? null);

const dayTypeLabel = { single: '当日往返', departure: '出发日', middle: '在途整天', return: '返程日' } as const;

const spanDates = computed(() => {
  const s = startAt.value.slice(0, 10);
  const e = endAt.value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e) || e < s) return [];
  const count = Math.min(30, Math.round((Date.parse(`${e}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`)) / 86_400_000));
  return Array.from({ length: count + 1 }, (_, i) => new Date(Date.parse(`${s}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
});

async function calculate() {
  if (props.locked || busy.value) return;
  busy.value = true;
  failure.value = '';
  const rateFen = Math.round(Number(dailyRateYuan.value || '100') * 100);
  const hostedMeals = Object.entries(hostedDates.value).flatMap(([date, meals]) =>
    (['breakfast', 'lunch', 'dinner'] as const).filter((m) => meals[m]).map((meal) => ({ date, meal })),
  );
  try {
    const breakdown = await $fetch<AllowanceBreakdown>(`/api/trips/${encodeURIComponent(props.tripId)}/allowance`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { startAt: startAt.value, endAt: endAt.value, dailyRateFen: Math.max(0, rateFen), hostedMeals },
    });
    result.value = breakdown;
    emit('saved', breakdown);
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '津贴计算失败，请检查起止时间';
  } finally {
    busy.value = false;
  }
}

function toggleMeal(date: string, meal: 'breakfast' | 'lunch' | 'dinner') {
  const cur = hostedDates.value[date] ?? { breakfast: false, lunch: false, dinner: false };
  hostedDates.value[date] = { ...cur, [meal]: !cur[meal] };
}
</script>

<template>
  <section aria-label="出差津贴按天计算器" class="grid gap-3 rounded-xl border border-border bg-muted/20 p-3.5 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <strong class="text-sm font-semibold text-foreground">出差津贴 / 餐补按天计算</strong>
      <span v-if="result" class="font-semibold text-primary tabular-nums">合计 {{ money(result.totalFen) }}</span>
    </div>
    <div class="grid gap-2 sm:grid-cols-3">
      <div class="grid gap-1">
        <UiTravelDate v-model="startDatePart" label="出发日期" :disabled="locked" />
        <label class="grid gap-0.5 text-[11px] text-muted-foreground">出发时间
          <UiInput v-model="startTimePart" :disabled="locked" placeholder="09:00" maxlength="5" class="tabular-nums" />
        </label>
      </div>
      <div class="grid gap-1">
        <UiTravelDate v-model="endDatePart" :min="startDatePart" label="返程日期" :disabled="locked" />
        <label class="grid gap-0.5 text-[11px] text-muted-foreground">返程时间
          <UiInput v-model="endTimePart" :disabled="locked" placeholder="18:00" maxlength="5" class="tabular-nums" />
        </label>
      </div>
      <label class="grid content-start gap-1 text-muted-foreground">日补贴标准（元）
        <UiInput v-model="dailyRateYuan" :disabled="locked" inputmode="numeric" />
      </label>
    </div>
    <div v-if="spanDates.length && !locked" class="grid gap-1">
      <span class="text-muted-foreground">客户请客扣减餐次（早餐 20% / 午餐 40% / 晚餐 40%）：</span>
      <div class="flex flex-wrap gap-1.5">
        <div v-for="d in spanDates.slice(0, 10)" :key="d" class="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-1 tabular-nums">
          <span class="font-medium">{{ d.slice(5) }}</span>
          <button v-for="m in ([['breakfast', '早'], ['lunch', '午'], ['dinner', '晚']] as const)" :key="m[0]" type="button"
            class="rounded px-1 py-0.5 transition-colors"
            :class="hostedDates[d]?.[m[0]] ? 'bg-primary text-white' : 'bg-muted text-muted-foreground'"
            @click="toggleMeal(d, m[0])">{{ m[1] }}</button>
        </div>
      </div>
    </div>
    <UiButton v-if="!locked" size="sm" variant="outline" class="justify-self-start" :disabled="busy" @click="calculate">
      {{ busy ? '计算中…' : '服务端计算逐日明细' }}
    </UiButton>
    <p v-if="failure" role="alert" class="text-[var(--risk)]">{{ failure }}</p>
    <table v-if="result?.days.length" class="w-full border-collapse text-left tabular-nums">
      <thead>
        <tr class="border-b border-border text-muted-foreground">
          <th class="py-1">日期</th><th class="py-1">类型</th><th class="py-1">系数</th><th class="py-1">扣减</th><th class="py-1 text-right">应发</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border">
        <tr v-for="day in result.days" :key="day.date">
          <td class="py-1">{{ day.date }}</td>
          <td class="py-1">{{ dayTypeLabel[day.dayType] }}</td>
          <td class="py-1">{{ day.coefficient * 100 }}%</td>
          <td class="py-1 text-muted-foreground">-{{ money(day.deductionFen) }}</td>
          <td class="py-1 text-right font-medium">{{ money(day.finalFen) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
