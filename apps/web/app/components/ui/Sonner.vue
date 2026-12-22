<script setup lang="ts">
import { Toaster } from 'vue-sonner';
import 'vue-sonner/style.css';
</script>

<template>
  <Toaster theme="light" position="top-center" :duration="2500" :visible-toasts="2"
    :toast-options="{ classes: { toast: 'bg-card text-foreground border-border', description: 'text-muted-foreground' } }" />
</template>
