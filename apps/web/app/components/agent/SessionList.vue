<script setup lang="ts">
import { Ellipsis, MessageCircle, Pin, Plus, Search, X } from 'lucide-vue-next';
import { DropdownMenuRoot, DropdownMenuTrigger, DropdownMenuPortal, DropdownMenuContent, DropdownMenuItem } from 'reka-ui';
import type { SessionSummary } from '@travelflow/shared/protocol';
import { runStatusLabel } from '~/lib/ui';
import { toast } from 'vue-sonner';

const props = defineProps<{ sessions: SessionSummary[]; kind: SessionSummary['kind']; selected?: string; error?: boolean }>();
const emit = defineEmits<{ choose: [session: SessionSummary]; create: []; retry: [] }>();
const query = ref('');
const results = shallowRef<SessionSummary[]>();
const cursor = ref<string | null>(null);
const errorText = ref('');
const loading = ref(false);
const renaming = shallowRef<SessionSummary>();
const editOpen = ref(false);
const title = ref('');
const items = computed(() => results.value ?? props.sessions);
const visibleLimit = ref(20);
const displayItems = computed(() => results.value ? results.value : items.value.slice(0, visibleLimit.value));
const todayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const sessionDay = (value?: string | null) => value ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(value)) : '';
const grouped = computed(() => {
  if (results.value) return [{ label: '搜索结果', items: results.value }];
  const pinned: SessionSummary[] = [];
  const today: SessionSummary[] = [];
  const earlier: SessionSummary[] = [];
  for (const s of displayItems.value) {
    if (s.pinned) pinned.push(s);
    else if (sessionDay(s.updatedAt) === todayKey) today.push(s);
    else earlier.push(s);
  }
  const sections: { label: string; items: SessionSummary[] }[] = [];
  if (pinned.length) sections.push({ label: '已置顶', items: pinned });
  if (today.length) sections.push({ label: '今天', items: today });
  if (earlier.length) sections.push({ label: '更早', items: earlier });
  return sections;
});
let searchEpoch = 0;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => { if (searchTimer) clearTimeout(searchTimer); });
watch(query, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  if (!value.trim()) { results.value = undefined; cursor.value = null; errorText.value = ''; return; }
  searchTimer = setTimeout(() => { void search(); }, 250);
});
async function search(append = false) {
  const q = query.value.trim();
  const epoch = ++searchEpoch;
  loading.value = true;
  errorText.value = '';
  try {
    if (!q) { results.value = undefined; cursor.value = null; return; }
    const page = await $fetch<{ sessions: SessionSummary[]; nextCursor: string | null }>('/api/sessions/search', {
      method: 'POST', body: { kind: props.kind, q, cursor: append ? cursor.value : undefined },
    });
    if (epoch !== searchEpoch) return;
    results.value = append ? [...(results.value ?? []), ...page.sessions] : page.sessions;
    cursor.value = page.nextCursor;
  } catch { if (epoch === searchEpoch) errorText.value = '搜索失败，请重试。'; }
  finally { if (epoch === searchEpoch) loading.value = false; }
}
function rename(item: SessionSummary) {
  renaming.value = item;
  title.value = item.title;
  editOpen.value = true;
}
async function update(item: SessionSummary, change: { title?: string; pinned?: boolean }) {
  if (loading.value) return;
  loading.value = true;
  errorText.value = '';
  try {
    await $fetch(`/api/sessions/${encodeURIComponent(item.id)}/display`, {
      method: 'PATCH', body: { ...change, expectedVersion: item.displayVersion ?? 0 },
    });
    editOpen.value = false;
    toast.success(change.title ? '会话标题已保存' : change.pinned ? '会话已置顶' : '已取消置顶');
    emit('retry');
    if (query.value.trim()) await search();
  } catch { errorText.value = '无法保存会话设置。请刷新列表后重试。'; }
  finally { loading.value = false; }
}
</script>

<template>
  <div class="grid min-w-0 gap-3">
    <UiButton variant="outline" class="justify-start" @click="$emit('create')"><Plus aria-hidden="true" />新会话</UiButton>
    <form class="relative flex items-center" @submit.prevent="search()">
      <Search class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
      <UiInput v-model="query" type="search" maxlength="160" aria-label="搜索我的会话" placeholder="搜索我的会话"
        class="min-h-10 min-w-0 flex-1 rounded-lg border bg-background pr-8 pl-8 text-sm sm:min-h-9" />
      <button v-if="query" type="button" aria-label="清除会话搜索" class="absolute right-1.5 grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted" @click="query = ''">
        <X class="size-3.5" aria-hidden="true" />
      </button>
    </form>
    <p v-if="errorText" role="alert" class="text-xs text-[var(--risk)]">{{ errorText }}</p>
    <p v-if="loading && !items.length" role="status" class="px-2 text-xs text-muted-foreground">正在搜索会话…</p>
    <p v-if="error" class="grid justify-items-start gap-2 text-sm text-muted-foreground">会话列表暂不可用<UiButton variant="secondary" @click="$emit('retry')">重试</UiButton></p>
    <p v-else-if="!items.length && !loading" class="px-2 text-sm text-muted-foreground">{{ query ? '没有匹配的会话' : '暂无会话' }}</p>
    <div v-else-if="grouped.length" class="grid min-w-0 gap-3">
      <section v-for="section in grouped" :key="section.label" class="grid min-w-0 gap-1">
        <p class="px-2 text-[11px] font-medium text-muted-foreground">{{ section.label }}</p>
        <ul class="grid min-w-0 gap-1">
          <li v-for="session in section.items" :key="session.id" class="min-w-0 rounded-lg border px-2.5 py-2 transition-colors"
            :class="selected === session.id ? 'border-primary bg-[var(--coral-soft)]' : 'border-transparent hover:border-border hover:bg-muted/40'">
            <div class="flex min-w-0 items-center gap-1">
            <UiButton variant="ghost" size="sm" :aria-current="selected === session.id ? 'true' : undefined"
              class="min-w-0 grow shrink justify-start gap-2 px-0 text-left text-sm"
              :class="selected === session.id ? 'font-semibold text-primary' : 'font-medium text-foreground'"
              @click="$emit('choose', session)">
              <Pin v-if="session.pinned" class="size-3.5 shrink-0" aria-label="已置顶" /><MessageCircle v-else class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ session.title }}</span>
            </UiButton>
            <DropdownMenuRoot>
              <DropdownMenuTrigger as-child><UiButton variant="ghost" size="sm" aria-label="会话操作"><Ellipsis aria-hidden="true" /></UiButton></DropdownMenuTrigger>
              <DropdownMenuPortal><DropdownMenuContent :side-offset="4" class="z-[80] rounded-lg border bg-popover p-1 text-sm shadow-lg">
                <DropdownMenuItem class="cursor-default rounded px-3 py-2 outline-none data-[highlighted]:bg-muted" @select="rename(session)">重命名</DropdownMenuItem>
                <DropdownMenuItem class="cursor-default rounded px-3 py-2 outline-none data-[highlighted]:bg-muted" @select="update(session, { pinned: !session.pinned })">{{ session.pinned ? '取消置顶' : '置顶会话' }}</DropdownMenuItem>
              </DropdownMenuContent></DropdownMenuPortal>
            </DropdownMenuRoot>
            </div>
            <div class="mt-1 flex items-center justify-between gap-2 pl-5 text-[11px] text-muted-foreground">
              <span class="truncate font-mono">{{ session.tripId ?? (session.kind === 'policy' ? '制度' : '差旅') }}</span>
              <span class="shrink-0">{{ session.latestStatus ? `状态：${runStatusLabel(session.latestStatus)}` : '草稿' }}</span>
            </div>
          </li>
        </ul>
      </section>
    </div>
    <UiButton v-if="!results && items.length > visibleLimit" size="sm" variant="ghost" @click="visibleLimit += 20">加载更早会话（剩余 {{ items.length - visibleLimit }}）</UiButton>
    <UiButton v-if="cursor" size="sm" variant="outline" :disabled="loading" @click="search(true)">更多结果</UiButton>
    <UiAdaptivePanel v-model:open="editOpen" title="重命名会话" description="修改该会话在历史列表显示的标题">
      <form v-if="renaming" class="grid gap-3" @submit.prevent="update(renaming, { title: title.trim() })">
        <label class="grid gap-1 text-sm">会话标题<UiInput v-model="title" maxlength="60" required /></label>
        <UiButton type="submit" :disabled="loading || !title.trim()">保存标题</UiButton>
      </form>
    </UiAdaptivePanel>
  </div>
</template>
