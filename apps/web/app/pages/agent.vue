<script setup lang="ts">
import { travelQuery } from '~/lib/travel-links';

definePageMeta({ middleware: 'employee' });

// Compatibility entry: old /agent links keep working, then collapse to the
// canonical /trips page. Unknown, empty, array or oversized parameters drop.
const route = useRoute();
await navigateTo({ path: '/trips', query: travelQuery(route.query) }, { replace: true });
</script>

<template><div /></template>
