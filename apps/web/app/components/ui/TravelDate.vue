<script setup lang="ts">
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-vue-next';
import {
  CalendarRoot, CalendarHeader, CalendarHeading, CalendarPrev, CalendarNext, CalendarGrid, CalendarGridHead, CalendarGridBody,
  CalendarGridRow, CalendarHeadCell, CalendarCell, CalendarCellTrigger, PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent,
  type DateValue,
} from 'reka-ui';
const props = defineProps<{ label: string; hideLabel?: boolean; min?: string; max?: string; disabled?: boolean; required?: boolean }>();
const model = defineModel<string>({ default: '' });
const emit = defineEmits<{ change: [] }>();
const open = ref(false);
const touched = ref(false);
const id = useId();
const error = computed(() => touched.value && model.value && (unavailable(model.value)) ? '日期不在可选范围。' : '');
function unavailable(value: string) {
  return Boolean((props.min && value < props.min) || (props.max && value > props.max));
}
function commit(value: string) {
  if (value && unavailable(value)) return;
  model.value = value;
  open.value = false;
  touched.value = true;
  emit('change');
}
function shanghaiToday() {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  return date.format(new Date());
}
</script>

<template>
  <div data-slot="field" class="grid min-w-0 gap-1 text-sm">
    <label :for="id" class="text-xs font-medium text-muted-foreground" :class="hideLabel && 'sr-only'">{{ label }}</label>
    <div class="flex min-w-0 items-stretch rounded-lg border bg-background focus-within:border-primary">
      <input :id="id" v-model="model" type="date" :min="min" :max="max" :disabled="disabled" :required="required"
        :aria-invalid="Boolean(error)" :aria-describedby="error ? id + '-error' : undefined"
        class="min-h-11 w-0 flex-1 bg-transparent px-2 text-base focus-visible:outline-none [&::-webkit-calendar-picker-indicator]:hidden sm:text-sm"
        @change="touched = true; emit('change')" @blur="touched = true" />
      <PopoverRoot v-model:open="open">
        <PopoverTrigger as-child><UiButton type="button" variant="ghost" size="icon" aria-label="打开日历" :disabled="disabled"><CalendarDays aria-hidden="true" /></UiButton></PopoverTrigger>
        <PopoverPortal><PopoverContent :side-offset="5" class="z-[85] max-w-[calc(100vw-1rem)] rounded-xl border bg-popover p-2 shadow-md">
          <CalendarRoot v-slot="{ weekDays, grid }" locale="zh-CN" :week-starts-on="1" :is-date-unavailable="(day: DateValue) => unavailable(day.toString())"
            @update:model-value="value => value && commit(value.toString())">
            <CalendarHeader class="flex items-center justify-between">
              <CalendarPrev as-child><UiButton size="sm" variant="ghost" aria-label="上一月"><ChevronLeft aria-hidden="true" /></UiButton></CalendarPrev>
              <CalendarHeading class="text-sm font-medium" />
              <CalendarNext as-child><UiButton size="sm" variant="ghost" aria-label="下一月"><ChevronRight aria-hidden="true" /></UiButton></CalendarNext>
            </CalendarHeader>
            <CalendarGrid v-for="month in grid" :key="month.value.toString()" class="mx-auto border-collapse text-center">
              <CalendarGridHead><CalendarGridRow><CalendarHeadCell v-for="(day, i) in weekDays" :key="i" class="py-1.5 text-xs text-muted-foreground">{{ day }}</CalendarHeadCell></CalendarGridRow></CalendarGridHead>
              <CalendarGridBody>
                <CalendarGridRow v-for="(week, i) in month.rows" :key="i">
                  <CalendarCell v-for="day in week" :key="day.toString()" :date="day">
                    <CalendarCellTrigger :day="day" :month="month.value" class="grid size-10 place-items-center rounded-md text-sm hover:bg-muted data-[outside-view]:text-muted-foreground data-[unavailable]:line-through"
                      :class="day.toString() === model && 'bg-primary text-primary-foreground'" />
                  </CalendarCell>
                </CalendarGridRow>
              </CalendarGridBody>
            </CalendarGrid>
          </CalendarRoot>
          <div class="mt-1 flex justify-between gap-2 border-t pt-1">
            <UiButton type="button" size="sm" variant="ghost" :disabled="unavailable(shanghaiToday())" @click="commit(shanghaiToday())">今天</UiButton>
            <UiButton v-if="!required" type="button" size="sm" variant="ghost" @click="commit('')">清空</UiButton>
          </div>
        </PopoverContent></PopoverPortal>
      </PopoverRoot>
    </div>
    <p v-if="error" :id="id + '-error'" class="text-xs text-[var(--risk)]">{{ error }}</p>
  </div>
</template>
