<script setup lang="ts">
import { Download, ExternalLink, Search, Upload } from 'lucide-vue-next';
import type { KnowledgeDocument, KnowledgeResults } from '@travelflow/shared/policy';

const request = useRequestFetch();
const question = ref('');
const activeQuestion = ref('');
const selected = shallowRef<File>();
const sourceUrl = ref('');
const input = useTemplateRef<HTMLInputElement>('file-input');
const uploading = ref(false);
const uploadStatus = ref('');
const uploadError = ref('');

const { data, status, error, refresh } = await useAsyncData('knowledge-library', (_app, { signal }) =>
  request<KnowledgeResults>('/api/knowledge', { query: { q: activeQuestion.value || undefined }, signal }),
  { watch: [activeQuestion] });

const documents = computed(() => data.value?.documents ?? []);
const visibleDocLimit = ref(20);
const visibleDocuments = computed(() => documents.value.slice(0, visibleDocLimit.value));
const evidence = computed(() => {
  const sources = new Map(documents.value.map((document) => [document.id, document]));
  return (data.value?.matches ?? []).flatMap((match) => {
    const document = sources.get(match.documentId);
    return document ? [{ ...match, document }] : [];
  });
});

function chooseFile(event: Event) {
  selected.value = (event.target as HTMLInputElement).files?.[0];
  uploadStatus.value = '';
  uploadError.value = '';
}

async function upload() {
  if (!selected.value || uploading.value) return;
  const form = new FormData();
  form.set('file', selected.value);
  if (sourceUrl.value.trim()) form.set('sourceUrl', sourceUrl.value.trim());
  uploading.value = true;
  uploadError.value = '';
  uploadStatus.value = '';
  try {
    const result = await $fetch<{ document: KnowledgeDocument; duplicate: boolean }>('/api/knowledge', {
      method: 'POST', body: form, headers: { 'idempotency-key': crypto.randomUUID() },
    });
    uploadStatus.value = result.duplicate ? `已收录 ${result.document.name}` : `已收录并索引 ${result.document.name}`;
    selected.value = undefined;
    sourceUrl.value = '';
    if (input.value) input.value.value = '';
    await refresh();
  } catch (cause) {
    uploadError.value = (cause as { data?: { message?: string } })?.data?.message ?? '上传失败，请重试。';
  } finally { uploading.value = false; }
}

function search() {
  activeQuestion.value = question.value.trim();
}
</script>

<template>
  <section class="grid gap-4" aria-label="知识文档">
    <div class="grid gap-4 md:grid-cols-2">
      <UiCard class="p-4 sm:p-5">
        <h2 class="text-sm font-semibold">导入原件</h2>
        <form class="mt-3 grid gap-3" @submit.prevent="upload">
          <label class="grid min-w-0 gap-1 text-sm">
            选择文件
            <input ref="file-input" type="file" accept=".pdf,.docx,.md,.txt" :disabled="uploading"
              class="w-full min-w-0 text-sm file:mr-2 file:rounded-md file:border-0 file:bg-muted file:px-2.5 file:py-1.5" @change="chooseFile" />
          </label>
          <label class="grid gap-1 text-sm">
            来源链接（选填）
            <input v-model="sourceUrl" type="url" maxlength="2048" placeholder="https://"
              class="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </label>
          <p class="text-xs text-muted-foreground">PDF、DOCX、Markdown 或 TXT，每份最多 8 MiB。只有本人可以查阅导入的文档。</p>
          <UiButton class="justify-self-start" type="submit" :disabled="!selected || uploading"><Upload aria-hidden="true" />{{ uploading ? '正在索引…' : '上传并索引' }}</UiButton>
          <p v-if="uploadStatus" role="status" class="text-sm">{{ uploadStatus }}</p>
          <p v-if="uploadError" role="alert" class="text-sm text-[var(--risk)]">{{ uploadError }}</p>
        </form>
      </UiCard>
      <UiCard class="p-4 sm:p-5">
        <h2 class="text-sm font-semibold">从文档找依据</h2>
        <form class="mt-3 grid gap-3" role="search" aria-label="搜索知识文档" @submit.prevent="search">
          <label class="grid gap-1 text-sm">
            搜索问题
            <UiInput v-model="question" type="search" maxlength="160" placeholder="例如：机场接驳费用需要什么证明？"
              class="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </label>
          <UiButton class="justify-self-start" type="submit" :disabled="!question.trim()"><Search aria-hidden="true" />查找依据</UiButton>
          <p class="text-xs text-muted-foreground">检索会返回正文片段和出处，企业报销按适用制度执行。</p>
        </form>
      </UiCard>
    </div>
    <div v-if="error" class="flex items-center gap-3 text-sm" role="alert">
      知识文档暂不可用<UiButton variant="outline" @click="refresh()">重试</UiButton>
    </div>
    <section v-else-if="activeQuestion" class="grid gap-2" aria-label="命中的正文">
      <h2 class="text-sm font-semibold">命中的正文</h2>
      <p v-if="status === 'pending'" role="status" class="text-sm text-muted-foreground">正在检索正文…</p>
      <p v-else-if="!evidence.length" role="status" class="text-sm text-muted-foreground">当前已导入的文档中没有找到相关依据。</p>
      <UiCard v-for="match in (status === 'pending' ? [] : evidence)" :key="match.id" class="space-y-2 p-4">
        <h3 class="break-all text-sm font-semibold">{{ match.document.name }} · {{ match.locator }}</h3>
        <p class="whitespace-pre-wrap break-words text-sm leading-relaxed">{{ match.text }}</p>
        <a :href="match.document.downloadUrl" :aria-label="`下载原件 · ${match.document.name}`"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"><Download class="size-3" aria-hidden="true" />下载原件</a>
      </UiCard>
    </section>
    <section aria-label="已导入的文档" class="grid gap-2">
      <h2 class="text-sm font-semibold">已导入的文档 · {{ documents.length }}</h2>
      <p v-if="!documents.length" class="text-sm text-muted-foreground">上传一份文档后，就可以检索它的正文。</p>
      <ul v-else class="divide-y divide-border rounded-xl border border-border bg-card">
        <li v-for="document in visibleDocuments" :key="document.id" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3">
          <span class="min-w-0 break-all text-sm font-medium">{{ document.name }}</span>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-primary">
            <a v-if="document.sourceUrl" :href="document.sourceUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 hover:underline">
              发布来源<ExternalLink class="size-3" aria-hidden="true" />
            </a>
            <a :href="document.downloadUrl" class="hover:underline">下载原件</a>
          </div>
        </li>
      </ul>
      <UiButton v-if="documents.length > visibleDocLimit" size="sm" variant="ghost" class="justify-self-center" @click="visibleDocLimit += 20">
        加载更多（剩余 {{ documents.length - visibleDocLimit }} 份）
      </UiButton>
    </section>
  </section>
</template>
