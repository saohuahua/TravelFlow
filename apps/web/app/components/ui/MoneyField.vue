<script setup lang="ts">
const props = defineProps<{ label: string; placeholder?: string; negative?: boolean; disabled?: boolean }>();
const value = defineModel<string>({ default: '' });
const touched = ref(false);
const id = useId();
const error = computed(() => touched.value && value.value && !(props.negative ? /^-?\d{1,12}(?:\.\d{0,2})?$/ : /^\d{1,12}(?:\.\d{0,2})?$/).test(value.value)
  ? '请输入最多两位小数的金额。' : '');
</script>

<template>
  <div data-slot="field" class="grid min-w-0 gap-1">
    <label :for="id" class="text-xs font-medium text-muted-foreground">{{ label }}</label>
    <div class="flex min-h-11 min-w-0 items-center gap-1 rounded-lg border bg-background px-2.5 focus-within:border-primary">
      <span aria-hidden="true" class="text-sm text-muted-foreground">¥</span>
      <input :id="id" v-model.trim="value" inputmode="decimal" :placeholder="placeholder" :disabled="disabled"
        :aria-invalid="Boolean(error)" :aria-describedby="error ? id + '-error' : undefined"
        class="w-0 grow bg-transparent py-2 text-base tabular-nums focus-visible:outline-none" @blur="touched = true" />
    </div>
    <p v-if="error" :id="id + '-error'" class="text-xs text-[var(--risk)]">{{ error }}</p>
  </div>
</template>
