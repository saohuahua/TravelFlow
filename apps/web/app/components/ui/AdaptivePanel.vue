<script setup lang="ts">
import { X } from 'lucide-vue-next';
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger } from 'reka-ui';
import { DrawerClose, DrawerContent, DrawerDescription, DrawerOverlay, DrawerPortal, DrawerRoot, DrawerTitle, DrawerTrigger } from 'vaul-vue';
import { ADAPTIVE_PANEL_KEY } from '~/lib/ui';

provide(ADAPTIVE_PANEL_KEY, true);
defineProps<{ title: string; description: string }>();
const open = defineModel<boolean>('open', { default: false });
const mobile = ref(false);
let media: MediaQueryList | undefined;
const sync = () => { mobile.value = Boolean(media?.matches); };
onMounted(() => {
  media = window.matchMedia('(max-width: 767px)');
  sync();
  media.addEventListener('change', sync);
});
onBeforeUnmount(() => media?.removeEventListener('change', sync));
</script>

<template>
  <component :is="mobile ? DrawerRoot : DialogRoot" v-model:open="open">
    <component :is="mobile ? DrawerTrigger : DialogTrigger" v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </component>
    <component :is="mobile ? DrawerPortal : DialogPortal">
      <component :is="mobile ? DrawerOverlay : DialogOverlay" class="panel-overlay" />
      <component :is="mobile ? DrawerContent : DialogContent" class="panel-content flex flex-col" :class="mobile ? 'panel-drawer' : 'panel-sheet'">
        <div v-if="mobile" class="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />
        <div class="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-2">
          <div>
            <component :is="mobile ? DrawerTitle : DialogTitle" class="text-lg font-semibold">{{ title }}</component>
            <component :is="mobile ? DrawerDescription : DialogDescription" class="sr-only">{{ description }}</component>
          </div>
          <component :is="mobile ? DrawerClose : DialogClose" as-child>
            <UiButton variant="ghost" size="icon" aria-label="关闭"><X aria-hidden="true" /></UiButton>
          </component>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5"><slot /></div>
        <div
          v-if="$slots.footer"
          class="sticky bottom-0 shrink-0 border-t border-border bg-background/95 px-4 pt-2.5 pb-[calc(0.625rem+var(--safe-bottom))] backdrop-blur"
        >
          <div class="grid grid-cols-3 gap-2">
            <slot name="footer" />
          </div>
        </div>
      </component>
    </component>
  </component>
</template>
