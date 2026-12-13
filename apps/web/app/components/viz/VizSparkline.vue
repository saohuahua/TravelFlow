<script setup lang="ts">
const props = withDefaults(defineProps<{
  points: number[];
  color?: string;
  height?: number;
  fill?: boolean;
  label?: string;
}>(), {
  color: '#c52248',
  height: 32,
  fill: true,
  label: '趋势曲线',
});

const coords = computed(() => {
  const vals = props.points.length ? props.points : [0, 0];
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const padY = 4;
  const usableH = 32 - padY * 2;
  return vals.map((val, idx) => {
    const x = vals.length === 1 ? 60 : (idx / (vals.length - 1)) * 120;
    const y = 32 - padY - ((val - min) / span) * usableH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), val };
  });
});

const linePath = computed(() =>
  coords.value.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' '),
);

const areaPath = computed(() => {
  const pts = coords.value;
  if (!pts.length) return '';
  return `${linePath.value} L${pts.at(-1)!.x},32 L${pts[0]!.x},32 Z`;
});

const lastPoint = computed(() => coords.value.at(-1));
</script>

<template>
  <svg
    viewBox="0 0 120 32"
    preserveAspectRatio="none"
    :style="{ height: `${height}px` }"
    class="w-full overflow-visible"
    role="img"
    :aria-label="label"
  >
    <path v-if="fill && areaPath" :d="areaPath" :fill="color" fill-opacity="0.09" />
    <path v-if="linePath" :d="linePath" fill="none" :stroke="color" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    <circle v-if="lastPoint" :cx="lastPoint.x" :cy="lastPoint.y" r="2.2" :fill="color" />
  </svg>
</template>
