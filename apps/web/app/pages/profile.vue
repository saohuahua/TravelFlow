<script setup lang="ts">
import { ArrowRight, LogOut } from 'lucide-vue-next';
import { SwitchRoot, SwitchThumb } from 'reka-ui';
import type { Identity } from '@travelflow/shared/protocol';

definePageMeta({ middleware: 'employee' });
useHead({ title: '个人中心' });
const identity = useState<Identity | null>('identity');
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
    identity.value = null;
    clearNuxtData();
    await navigateTo('/auth', { replace: true });
  } catch { message.value = '退出失败，请重试'; }
  finally { busy.value = false; }
}
</script>

<template>
  <div class="page-width">
    <h1 class="mb-6 text-[1.75rem] font-bold tracking-tight">个人中心</h1>
    <div v-if="identity" class="grid max-w-[42rem] gap-4">
      <UiCard class="p-5 sm:p-6">
        <div class="flex items-center gap-3">
          <div class="grid size-12 place-items-center rounded-full bg-[var(--coral-soft)] font-semibold text-primary">{{ identity.name[0] }}</div>
          <div><h2 class="text-lg font-semibold">{{ identity.name }}</h2><p class="text-sm text-muted-foreground">{{ identity.organization }}</p></div>
        </div>
        <dl class="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 text-sm">
          <div><dt class="text-muted-foreground">部门</dt><dd class="mt-1 font-medium">{{ identity.department }}</dd></div>
          <div><dt class="text-muted-foreground">职级</dt><dd class="mt-1 font-medium">{{ identity.level }}</dd></div>
        </dl>
      </UiCard>
      <UiCard class="divide-y divide-border px-3">
        <NuxtLink to="/ask" class="flex min-h-12 items-center justify-between px-2 text-sm font-medium">我的差标<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" /></NuxtLink>
        <NuxtLink to="/agent" class="flex min-h-12 items-center justify-between px-2 text-sm font-medium">差旅会话<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" /></NuxtLink>
        <div class="flex min-h-14 items-center justify-between px-2 text-sm font-medium">
          <label for="compact-preference">紧凑显示</label>
          <SwitchRoot id="compact-preference" class="relative h-11 w-12 shrink-0 rounded-full before:absolute before:inset-x-0 before:top-[0.625rem] before:h-6 before:rounded-full before:bg-border data-[state=checked]:before:bg-primary"
            :model-value="identity.compact" :disabled="busy" @update:model-value="save">
            <SwitchThumb class="absolute top-[0.8125rem] left-[0.1875rem] size-[1.125rem] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-6" />
          </SwitchRoot>
        </div>
      </UiCard>
      <p v-if="message" class="text-sm text-muted-foreground" role="status">{{ message }}</p>
      <UiButton variant="outline" class="justify-self-start" :disabled="busy" @click="signOut"><LogOut aria-hidden="true" />退出登录</UiButton>
    </div>
  </div>
</template>
