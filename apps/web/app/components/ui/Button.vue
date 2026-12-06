<script setup lang="ts">
import { cva, type VariantProps } from 'class-variance-authority';
import { Primitive, type PrimitiveProps } from 'reka-ui';
import { cn } from '~/lib/ui';

const variants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  { variants: {
    variant: { default: 'bg-primary text-primary-foreground hover:bg-primary/90',
      outline: 'border border-border bg-background hover:bg-muted', ghost: 'hover:bg-muted',
      secondary: 'bg-muted hover:bg-border/70' },
    size: { default: 'min-h-11 px-4 py-2', icon: 'size-11' },
  }, defaultVariants: { variant: 'default', size: 'default' } },
);
defineProps<PrimitiveProps & { variant?: VariantProps<typeof variants>['variant']; size?: VariantProps<typeof variants>['size']; class?: string }>();
</script>

<template>
  <Primitive :as="as || 'button'" :as-child="asChild" :class="cn(variants({ variant, size }), $props.class)" data-slot="button">
    <slot />
  </Primitive>
</template>
