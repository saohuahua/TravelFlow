import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { getRequestHeader, type H3Event } from 'h3';
import { SaxesParser } from 'saxes';
import type { KnowledgeDocument } from '@travelflow/shared/policy';
import { boundedBody, fail } from './demo-http';
import { readPdfText } from './pdf-text';

const maxBytes = 8 * 1024 * 1024;
const maxText = 500_000;
const maxPdfPages = 160;
const decoder = new TextDecoder('utf-8', { fatal: true });
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
export const knowledgeMimes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

type Section = { locator: string; text: string };
export type KnowledgeFile = {
  name: string;
  format: KnowledgeDocument['format'];
  sourceUrl: string | null;
  bytes: Uint8Array;
  hash: string;
  sections: Section[];
};

function wordSections(bytes: Uint8Array): Section[] {
  const documentPath = 'word/document.xml';
  const files = unzipSync(bytes, { filter: ({ name, originalSize }) => {
    if (name !== documentPath) return false;
    if (originalSize > 4 * 1024 * 1024) throw new Error('DOCX XML size limit');
    return true;
  } });
  if (!files[documentPath]) throw new Error('Missing DOCX document');
  const parser = new SaxesParser({ xmlns: true });
  let root = false;
  let nesting = 0;
  let inText = false;
  let paragraph = 0;
  let text = '';
  const parts: Section[] = [];
  parser.on('doctype', () => { throw new Error('Unexpected DOCX doctype'); });
  parser.on('opentag', (tag) => {
    if (!nesting++ && (tag.local !== 'document' || !wordNamespaces.has(tag.uri))) throw new Error('Invalid DOCX root');
    root = true;
    if (!wordNamespaces.has(tag.uri)) return;
    if (tag.local === 'p') { paragraph++; text = ''; }
    if (tag.local === 't') inText = true;
    if (tag.local === 'tab') text += '\t';
    if (tag.local === 'br') text += '\n';
  });
  parser.on('text', (value) => { if (inText) text += value; });
  parser.on('closetag', (tag) => {
    nesting--;
    if (!wordNamespaces.has(tag.uri)) return;
    if (tag.local === 't') inText = false;
    if (tag.local === 'p' && text.trim()) parts.push({ locator: '第 ' + paragraph + ' 段', text: text.trim() });
  });
  parser.write(decoder.decode(files[documentPath])).close();
  if (!root) throw new Error('Empty DOCX document');
  return parts;
}

function textSections(text: string, markdown: boolean): Section[] {
  const sections: Section[] = [];
  let heading = '';
  let lineStart = 0;
  let block: string[] = [];
  const flush = () => {
    if (!block.length) return;
    sections.push({ locator: (heading ? heading + ' · ' : '') + '第 ' + lineStart + ' 行', text: block.join('\n').trim() });
    block = [];
  };
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    const nextHeading = markdown ? /^#{1,6}\s+(.+?)\s*$/.exec(line) : null;
    if (nextHeading || !line.trim()) flush();
    if (nextHeading) heading = nextHeading[1]!.slice(0, 160);
    else if (line.trim()) {
      if (!block.length) lineStart = index + 1;
      block.push(line);
    }
  }
  flush();
  return sections;
}

async function extract(bytes: Uint8Array, format: KnowledgeDocument['format']): Promise<Section[]> {
  if (format === 'pdf') {
    if (!/^%PDF-\d\.\d/.test(Buffer.from(bytes.subarray(0, 8)).toString('ascii'))) fail(422, 'KNOWLEDGE_FORMAT', '文件内容不是有效 PDF');
    const result = await readPdfText(bytes, maxPdfPages, maxText);
    if ('code' in result) {
      const messages = {
        PDF_IMAGE_PAGE: 'PDF 中没有可提取的文字。请先做 OCR 后重新上传',
        PDF_PAGE_LIMIT: 'PDF 最多支持 160 页，请拆为多个文件',
        PDF_TEXT_LIMIT: 'PDF 正文过长，请拆为多个文件',
        PDF_UNREADABLE: '无法读取 PDF，文件可能已损坏或加密',
      };
      fail(422, result.code, messages[result.code]);
    }
    return result.pages.map(({ page, text }) => ({ locator: '第 ' + page + ' 页', text: text.trim() }));
  }
  try {
    if (format === 'docx') return wordSections(bytes);
    const text = decoder.decode(bytes);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) throw new Error('Invalid text');
    return textSections(text, format === 'md');
  } catch {
    fail(422, 'KNOWLEDGE_UNREADABLE', '无法读取文件正文，请使用有效的 DOCX 或 UTF-8 文本文件');
  }
}

function sourceLink(value: FormDataEntryValue | null) {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && value.length <= 2048) {
    const url = URL.parse(value);
    if (url?.protocol === 'https:' && !url.username && !url.password) return url.href;
  }
  return fail(422, 'KNOWLEDGE_SOURCE_URL', '来源链接须为 HTTPS 地址');
}

export async function parseKnowledgeUpload(event: H3Event): Promise<KnowledgeFile> {
  const contentType = getRequestHeader(event, 'content-type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) fail(422, 'KNOWLEDGE_UPLOAD', '请上传一份知识文档');
  const request = await boundedBody(event, maxBytes + 8192);
  let form: FormData;
  try { form = await new Response(new Uint8Array(request), { headers: { 'content-type': contentType } }).formData(); }
  catch { fail(422, 'KNOWLEDGE_UPLOAD', '无法读取上传内容'); }
  const sources = form.getAll('sourceUrl');
  const files = form.getAll('file');
  const file = files[0];
  if (files.length !== 1 || !file || typeof file === 'string' || !file.size || sources.length > 1) fail(422, 'KNOWLEDGE_UPLOAD', '请上传一份有效文件');
  if (file.size > maxBytes) fail(413, 'KNOWLEDGE_FILE_SIZE', '每份文档最多 8 MiB');
  const name = file.name.split(/[\\/]/).at(-1)?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() ?? '';
  const format = name.split('.').length > 1 ? name.split('.').at(-1)!.toLowerCase() : '';
  if (!Object.hasOwn(knowledgeMimes, format) || name.length > 160) fail(422, 'KNOWLEDGE_FORMAT', '请选择文件名不超过 160 字符的 PDF、DOCX、Markdown 或 TXT');
  const sourceUrl = sourceLink(sources[0] ?? null);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = format as KnowledgeDocument['format'];
  const sections = (await extract(bytes, kind)).filter(({ text }) => text.length > 0);
  if (!sections.length) fail(422, 'KNOWLEDGE_EMPTY', '文件中没有可检索的正文');
  if (sections.reduce((length, { text }) => length + text.length, 0) > maxText || sections.length > 4000) {
    fail(422, 'KNOWLEDGE_TEXT_LIMIT', '文档正文过长，请拆为多个文件');
  }
  return { name, format: kind, sourceUrl, bytes, hash: createHash('sha256').update(bytes).digest('hex'), sections };
}
