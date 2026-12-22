<script setup lang="ts" generic="T extends string | number">
import { Check, ChevronDown } from 'lucide-vue-next';
import {
  ComboboxAnchor, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxPortal,
  ComboboxRoot, ComboboxTrigger, ComboboxViewport, RadioGroupItem, RadioGroupRoot,
  SelectContent, SelectIcon, SelectItem, SelectItemIndicator, SelectItemText, SelectPortal, SelectRoot, SelectTrigger, SelectValue,
  SelectViewport, ToggleGroupItem, ToggleGroupRoot,
} from 'reka-ui';
import { ADAPTIVE_PANEL_KEY } from '~/lib/ui';

type Option<V> = { value: V; label: string; description?: string; disabled?: boolean };
const props = withDefaults(defineProps<{
  options: (Option<T> | Option<string> | Option<number>)[]; label: string; placeholder?: string;
  disabled?: boolean; loading?: boolean; searchable?: boolean; withinPanel?: boolean; inline?: 'radio' | 'toggle'; hideLabel?: boolean; error?: string;
}>(), { placeholder: '请选择' });
const insidePanel = inject(ADAPTIVE_PANEL_KEY, false);
const model = defineModel<T | undefined>();
const id = useId();
const mobile = ref(false);
const drawer = ref(false);
const search = ref('');
let media: MediaQueryList | undefined;
const sync = () => { mobile.value = Boolean(media?.matches); };
onMounted(() => {
  media = window.matchMedia('(max-width: 767px)');
  sync();
  media.addEventListener('change', sync);
});
onScopeDispose(() => media?.removeEventListener('change', sync));
const key = (value: string | number) => (typeof value === 'number' ? 'n-' : 's-') + value;
const option = computed(() => props.options.find(({ value }) => value === model.value));
const selection = computed(() => option.value ? key(option.value.value) : '');
const invalid = computed(() => props.error || (model.value !== undefined && model.value !== '' && !option.value && !props.loading ? '选项已更新，请重新选择。' : ''));
const unavailable = computed(() => props.disabled || props.loading);
const display = computed(() => props.loading ? '读取中' : option.value?.label ?? props.placeholder);
const matching = computed(() => props.options.filter((item) => (item.label + (item.description ?? '')).toLowerCase().includes(search.value.trim().toLowerCase())));
function choose(value: unknown) {
  const selected = props.options.find((item) => key(item.value) === value && !item.disabled);
  if (!selected || unavailable.value) return;
  model.value = selected.value as T;
  drawer.value = false;
}
watch(drawer, (value) => { if (!value) search.value = ''; });
const triggerClass = 'flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 text-left text-sm text-foreground outline-none focus:border-ring focus-within:border-ring data-[state=open]:border-ring disabled:opacity-60 sm:min-h-9';
const menuClass = 'z-[90] max-h-72 overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md';
const itemClass = 'flex min-h-9 cursor-default select-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50';
</script>

<template>
  <div class="grid min-w-0 gap-1 text-xs text-muted-foreground">
    <span :id="id" :class="hideLabel && 'sr-only'">{{ label }}</span>
    <RadioGroupRoot v-if="inline === 'radio'" :model-value="selection" :aria-labelledby="id" :disabled="unavailable" class="flex flex-wrap gap-1.5" @update:model-value="choose">
      <RadioGroupItem v-for="row in options" :key="key(row.value)" :value="key(row.value)" :disabled="row.disabled"
        class="min-h-11 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:border-ring data-[state=checked]:border-primary data-[state=checked]:bg-[var(--coral-soft)] data-[state=checked]:text-primary sm:min-h-9">
        {{ row.label }}
      </RadioGroupItem>
    </RadioGroupRoot>
    <ToggleGroupRoot v-else-if="inline === 'toggle'" type="single" :model-value="selection" :aria-labelledby="id" :disabled="unavailable"
      class="flex flex-wrap gap-1.5" @update:model-value="choose">
      <ToggleGroupItem v-for="row in options" :key="key(row.value)" :value="key(row.value)" :disabled="row.disabled"
        class="min-h-11 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:border-ring data-[state=on]:border-primary data-[state=on]:bg-[var(--coral-soft)] data-[state=on]:text-primary sm:min-h-9">
        {{ row.label }}
      </ToggleGroupItem>
    </ToggleGroupRoot>
    <UiAdaptivePanel v-else-if="mobile && searchable && !(withinPanel || insidePanel)" v-model:open="drawer" :title="label" description="请选择一个选项">
      <template #trigger><UiButton variant="outline" :aria-label="label" :disabled="unavailable" :class="triggerClass"><span class="truncate">{{ display }}</span><ChevronDown class="size-4" /></UiButton></template>
      <div class="grid gap-2">
        <input v-model="search" type="search" :aria-label="'搜索' + label" class="min-h-11 min-w-0 rounded-lg border border-border bg-background px-2.5 text-base outline-none focus:border-ring" placeholder="搜索选项" />
        <p v-if="!matching.length" class="px-2 py-3 text-sm text-muted-foreground">没有匹配的选项</p>
        <UiButton v-for="row in matching" :key="key(row.value)" variant="ghost" :disabled="row.disabled"
          class="h-auto min-h-11 justify-between whitespace-normal text-left" :aria-pressed="selection === key(row.value)" @click="choose(key(row.value))">
          <span>{{ row.label }}<small v-if="row.description" class="block text-muted-foreground">{{ row.description }}</small></span>
          <Check v-if="selection === key(row.value)" class="text-primary" aria-hidden="true" />
        </UiButton>
      </div>
    </UiAdaptivePanel>
    <ComboboxRoot v-else-if="searchable" :model-value="selection || undefined" :disabled="unavailable" :ignore-filter="true" open-on-click
      @update:model-value="choose" @update:open="search = ''">
      <ComboboxAnchor :class="triggerClass">
        <ComboboxInput :aria-label="label" :aria-invalid="Boolean(invalid)" :display-value="() => option?.label ?? ''"
          :placeholder="display" class="min-w-0 grow bg-transparent text-sm outline-none" @input="search = ($event.target as HTMLInputElement).value" />
        <ComboboxTrigger class="focus-visible:outline-none" :aria-label="'展开' + label"><ChevronDown class="size-4" aria-hidden="true" /></ComboboxTrigger>
      </ComboboxAnchor>
      <ComboboxPortal>
        <ComboboxContent position="popper" :side-offset="4" :class="menuClass" class="min-w-[var(--reka-combobox-trigger-width)]">
          <ComboboxViewport>
            <ComboboxEmpty class="p-2 text-sm">没有匹配的选项</ComboboxEmpty>
            <ComboboxItem v-for="row in matching" :key="key(row.value)" :value="key(row.value)" :disabled="row.disabled" :class="itemClass">
              <span>{{ row.label }}<small v-if="row.description" class="block text-muted-foreground">{{ row.description }}</small></span>
              <ComboboxItemIndicator><Check class="size-4 text-primary" aria-hidden="true" /></ComboboxItemIndicator>
            </ComboboxItem>
          </ComboboxViewport>
        </ComboboxContent>
      </ComboboxPortal>
    </ComboboxRoot>
    <SelectRoot v-else :model-value="selection" :disabled="unavailable" @update:model-value="choose">
      <SelectTrigger :aria-label="label" :aria-invalid="Boolean(invalid)" :class="triggerClass">
        <SelectValue :placeholder="display" class="truncate" />
        <SelectIcon class="text-muted-foreground"><ChevronDown class="size-4" aria-hidden="true" /></SelectIcon>
      </SelectTrigger>
      <SelectPortal>
        <SelectContent position="popper" :side-offset="4" :class="menuClass" class="min-w-[var(--reka-select-trigger-width)]">
          <SelectViewport>
            <SelectItem v-for="row in options" :key="key(row.value)" :value="key(row.value)" :disabled="row.disabled" :class="itemClass">
              <SelectItemText>{{ row.label }}</SelectItemText>
              <SelectItemIndicator><Check class="size-4 text-primary" aria-hidden="true" /></SelectItemIndicator>
            </SelectItem>
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </SelectRoot>
    <span v-if="invalid" class="text-[var(--risk)]">{{ invalid }}</span>
  </div>
</template>
