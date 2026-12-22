import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import {
  planDayCount, planDayDate, planKindLabels, type PlanBody, type PlanExportFormat, type PlanExportIncludeField,
  type PlanExportView, type StoredPlan,
} from '@travelflow/shared/plan';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;

function timeLabel(item: PlanBody['items'][number]) {
  if (!item.startAt) return '时间待定';
  const start = item.startAt.slice(11);
  if (!item.endAt) return start;
  const end = item.endAt.slice(11);
  return item.endAt.slice(0, 10) === item.startAt.slice(0, 10) ? `${start}–${end}` : `${item.startAt.slice(5, 10)} ${start}–${item.endAt.slice(5, 10)} ${end}`;
}

export function buildExportView(plan: StoredPlan, options: { includeFields?: PlanExportIncludeField[]; exportedAt?: string } = {}): PlanExportView {
  const include = new Set(options.includeFields ?? []);
  const includeNotes = include.has('notes');
  const days = planDayCount(plan.body);
  const viewDays: PlanExportView['days'] = [];
  for (let day = 1; day <= days; day += 1) {
    const items = plan.body.items
      .filter((item) => item.day === day)
      .slice()
      .sort((a, b) => (a.startAt ?? '9999').localeCompare(b.startAt ?? '9999') || a.order - b.order || a.id.localeCompare(b.id));
    const date = planDayDate(plan.body, day);
    viewDays.push({
      day,
      label: date ? `第 ${day} 天 · ${date}` : `第 ${day} 天 · 日期待定`,
      items: items.map((item) => ({
        kind: planKindLabels[item.kind],
        title: item.title,
        time: timeLabel(item),
        ...(item.place ? { place: item.place } : {}),
        ...(includeNotes && item.note ? { note: item.note } : {}),
      })),
    });
  }
  const pending: string[] = [];
  for (const item of plan.body.items) {
    if (item.source === 'suggestion') pending.push(`${planKindLabels[item.kind]}「${item.title}」尚待核实`);
    else if (item.source === 'verified' && !item.startAt) pending.push(`${planKindLabels[item.kind]}「${item.title}」时间待定`);
  }
  if (!plan.body.startDate || !plan.body.endDate) pending.push('日期范围尚未确定');
  if (!plan.body.startDate) pending.push('未确定出发日期，无法换算具体日期');
  return {
    title: plan.body.title,
    ...(plan.body.city ? { city: plan.body.city } : {}),
    ...(plan.body.startDate ? { startDate: plan.body.startDate } : {}),
    ...(plan.body.endDate ? { endDate: plan.body.endDate } : {}),
    version: plan.version,
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    watermark: '规划草稿 · 非正式行程',
    days: viewDays,
    checks: plan.body.checks.map(({ label, done }) => ({ label, done })),
    refs: plan.body.refs.map(({ versionId, anchorId, appliesOn }) => ({ versionId, anchorId, appliesOn: [...appliesOn] })),
    pending,
    includedFields: [...include],
  };
}

export function previewHash(view: PlanExportView, format: PlanExportFormat) {
  return createHash('sha256').update(JSON.stringify({ view: { ...view, exportedAt: '' }, format })).digest('hex').slice(0, 32);
}

export function exportFilename(view: PlanExportView, format: PlanExportFormat) {
  const date = view.startDate ?? view.exportedAt.slice(0, 10);
  return `出行规划-${date}-v${view.version}.${format}`;
}

/* ---------------------------------- PDF ---------------------------------- */

function isWide(code: number) {
  return (code >= 0x1100 && code <= 0x11ff) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xffef)
    || (code >= 0x3000 && code <= 0x303f);
}

function textWidth(text: string, size: number) {
  let units = 0;
  for (const ch of text) units += isWide(ch.codePointAt(0)!) ? 1 : 0.52;
  return units * size;
}

function wrapLine(text: string, size: number, maxWidth: number): string[] {
  if (!text) return [''];
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    if (textWidth(current + ch, size) > maxWidth && current) {
      lines.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface PdfLine { text: string; size: number }

function pdfHex(text: string) {
  let hex = '';
  for (let i = 0; i < text.length; i += 1) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return `<${hex.toUpperCase()}>`;
}

function pdfPageStream(lines: PdfLine[], header: string, footer: string): string {
  const ops: string[] = [];
  let y = PAGE_HEIGHT - 36;
  ops.push('BT /F1 9 Tf 48 ' + y + ' Td ' + pdfHex(header) + ' Tj ET');
  y -= 26;
  for (const line of lines) {
    const hex = pdfHex(line.text);
    ops.push(`BT /F1 ${line.size} Tf ${MARGIN} ${y.toFixed(2)} Td ${hex} Tj ET`);
    y -= line.size * 1.55;
  }
  ops.push('BT /F1 9 Tf 48 28 Td ' + pdfHex(footer) + ' Tj ET');
  return ops.join('\n');
}

/** Minimal A4 PDF using the built-in Adobe-GB1 CID font: searchable Chinese text, repeat header, page footer. */
export function renderPlanPdf(view: PlanExportView): Uint8Array {
  const lines: PdfLine[] = [];
  const push = (text: string, size = 11) => { for (const part of wrapLine(text, size, PAGE_WIDTH - MARGIN * 2)) lines.push({ text: part, size }); };
  push(view.title, 18);
  const meta = [view.city, view.startDate && view.endDate ? `${view.startDate} 至 ${view.endDate}` : '', `版本 v${view.version}`].filter(Boolean).join(' · ');
  if (meta) push(meta, 10);
  push(`导出于 ${view.exportedAt.slice(0, 16).replace('T', ' ')} UTC`, 9);
  push('');
  push('每天安排', 14);
  for (const day of view.days) {
    push(day.label, 12);
    if (!day.items.length) push('  暂无安排', 10);
    for (const item of day.items) {
      const parts = [`  ${item.time}`, `[${item.kind}]`, item.title, item.place ? `@ ${item.place}` : '', item.note ? `— ${item.note}` : ''];
      push(parts.filter(Boolean).join(' '), 11);
    }
  }
  push('');
  push('交通与住宿待核项 / 尚未确认事项', 14);
  if (!view.pending.length) push('  无', 10);
  for (const item of view.pending) push(`  · ${item}`, 10);
  push('');
  push('出发前材料清单', 14);
  if (!view.checks.length) push('  暂无清单', 10);
  for (const check of view.checks) push(`  [${check.done ? '已核' : '未核'}] ${check.label}`, 10);
  push('');
  push('差标依据', 14);
  if (!view.refs.length) push('  暂无已核实的制度引用（待核实）', 10);
  for (const ref of view.refs) push(`  版本 ${ref.versionId} · 锚点 ${ref.anchorId} · 适用 ${ref.appliesOn.join('、') || '未标注'}`, 10);
  push('');
  push(`包含字段：${['标题、行程条目、清单', ...(view.includedFields.includes('notes') ? ['备注'] : [])].join('、')}。客户名称、预算、订单号、联系方式、原始票据与技术轨迹不在导出范围。`, 9);

  // paginate: remove the initial header space (40pt) and footer space (32pt)
  const usable = PAGE_HEIGHT - 36 - 26 - 28 - 24;
  const pages: PdfLine[][] = [];
  let page: PdfLine[] = [];
  let used = 0;
  for (const line of lines) {
    const height = line.size * 1.55;
    if (used + height > usable && page.length) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(line);
    used += height;
  }
  if (page.length) pages.push(page);
  if (!pages.length) pages.push([]);

  // object layout: 1 catalog, 2 pages, 3 type0 font, 4 descriptor,
  // 5 pages..., then content streams, then CIDFont
  const totalPages = pages.length;
  const pageStart = 5;
  const contentStart = pageStart + totalPages;
  const cidFontId = contentStart + totalPages;
  const pageIds = pages.map((_, index) => pageStart + index);
  const contentIds = pages.map((_, index) => contentStart + index);
  const objects: (string | Buffer)[] = [];
  const add = (value: string | Buffer) => { objects.push(value); return objects.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>`);
  add('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [' + cidFontId + ' 0 R] >>');
  add('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>');
  for (const id of pageIds) {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentStart + (id - pageStart)} 0 R >>`);
  }
  for (let index = 0; index < pages.length; index += 1) {
    const footer = `第 ${index + 1} 页 / 共 ${totalPages} 页 · 规划草稿 · 非正式行程`;
    const stream = pdfPageStream(pages[index]!, `${view.watermark} · ${view.title}`, footer);
    add(Buffer.from(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`, 'utf8'));
  }
  add('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 4 0 R >>');

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'binary')];
  const offsets: number[] = [0];
  let length = chunks[0]!.length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const head = Buffer.from(`${index + 1} 0 obj\n`, 'utf8');
    const body = typeof object === 'string' ? Buffer.from(object, 'utf8') : object;
    const tail = Buffer.from('\nendobj\n', 'utf8');
    chunks.push(head, body, tail);
    length += head.length + body.length + tail.length;
  });
  const xrefOffset = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'utf8'));
  return new Uint8Array(Buffer.concat(chunks));
}

/* ---------------------------------- DOCX ---------------------------------- */

function xml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function docxParagraph(text: string, heading?: 1 | 2 | 3, bold = false) {
  const style = heading ? `<w:pStyle w:val="Heading${heading}"/>` : '';
  const runProps = `<w:rPr>${bold ? '<w:b/>' : ''}</w:rPr>`;
  return `<w:p><w:pPr>${style}</w:pPr><w:r>${runProps}<w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
}

function docxTable(rows: string[][]) {
  const columns = rows[0]?.length ?? 1;
  const width = Math.floor(9000 / Math.max(1, columns));
  const grid = `<w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`;
  const body = rows.map((cells) => `<w:tr>${cells.map((cell) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${docxParagraph(cell)}</w:tc>`).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:color="999999"/><w:insideH w:val="single" w:sz="4" w:color="CCCCCC"/></w:tblBorders></w:tblPr>${grid}${body}</w:tbl>`;
}

/** Native editable DOCX: headings, paragraphs, tables and lists; no images, macros or remote resources. */
export function renderPlanDocx(view: PlanExportView): Uint8Array {
  const body: string[] = [];
  body.push(docxParagraph(`${view.watermark} · ${view.title}`, 1));
  const meta = [view.city, view.startDate && view.endDate ? `${view.startDate} 至 ${view.endDate}` : '', `版本 v${view.version}`, `导出 ${view.exportedAt.slice(0, 16).replace('T', ' ')} UTC`].filter(Boolean).join(' · ');
  body.push(docxParagraph(meta));
  body.push(docxParagraph('每天安排', 2));
  for (const day of view.days) {
    body.push(docxParagraph(day.label, 3));
    if (!day.items.length) { body.push(docxParagraph('暂无安排')); continue; }
    const rows = [['时间', '类型', '安排', '地点', ...(view.includedFields.includes('notes') ? ['备注'] : [])]];
    for (const item of day.items) {
      rows.push([item.time, item.kind, item.title, item.place ?? '', ...(view.includedFields.includes('notes') ? [item.note ?? ''] : [])]);
    }
    body.push(docxTable(rows));
  }
  body.push(docxParagraph('交通与住宿待核项 / 尚未确认事项', 2));
  if (!view.pending.length) body.push(docxParagraph('无'));
  for (const item of view.pending) body.push(docxParagraph(`• ${item}`));
  body.push(docxParagraph('出发前材料清单', 2));
  if (!view.checks.length) body.push(docxParagraph('暂无清单'));
  for (const check of view.checks) body.push(docxParagraph(`• [${check.done ? '已核' : '未核'}] ${check.label}`));
  body.push(docxParagraph('差标依据', 2));
  if (!view.refs.length) body.push(docxParagraph('暂无已核实的制度引用（待核实）'));
  for (const ref of view.refs) body.push(docxParagraph(`• 版本 ${ref.versionId} · 锚点 ${ref.anchorId} · 适用 ${ref.appliesOn.join('、') || '未标注'}`));
  body.push(docxParagraph('默认不包含客户名称、预算、订单号、联系方式、原始票据与技术轨迹；备注仅在选择后包含。'));

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="SimSun"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'word/document.xml': strToU8(documentXml),
    'word/styles.xml': strToU8(stylesXml),
    'word/_rels/document.xml.rels': strToU8(documentRels),
  });
}

/* ---------------------------------- ICS ---------------------------------- */

function icsEscape(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function foldIcs(line: string) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (currentBytes + bytes > limit) {
      out.push(current);
      current = '';
      currentBytes = 0;
      limit = 74; // account for the leading space on continuation lines
    }
    current += ch;
    currentBytes += bytes;
  }
  if (current) out.push(current);
  return out.join('\r\n ');
}

function icsDate(date: string) { return date.replace(/-/g, ''); }
function icsDateTime(local: string) { return `${local.slice(0, 10).replace(/-/g, '')}T${local.slice(11, 16).replace(':', '')}00`; }

export function renderPlanIcs(plan: StoredPlan, options: { includeFields?: PlanExportIncludeField[]; exportedAt?: string } = {}) {
  const includeNotes = (options.includeFields ?? []).includes('notes');
  const stamp = (options.exportedAt ?? new Date().toISOString()).replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines: string[] = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TravelFlow//Plan Draft//ZH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Shanghai', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800', 'TZNAME:CST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  let effective = 0;
  let skipped = 0;
  const items = plan.body.items.slice().sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? '') || a.day - b.day || a.order - b.order);
  for (const item of items) {
    const allDay = planDayDate(plan.body, item.day);
    if (!item.startAt && !allDay) { skipped += 1; continue; }
    effective += 1;
    lines.push('BEGIN:VEVENT');
    lines.push(foldIcs(`UID:plan-${plan.id}-${item.id}@travelflow`));
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SEQUENCE:${Math.max(0, plan.version - 1)}`);
    if (item.startAt) {
      lines.push(`DTSTART;TZID=Asia/Shanghai:${icsDateTime(item.startAt)}`);
      if (item.endAt) lines.push(`DTEND;TZID=Asia/Shanghai:${icsDateTime(item.endAt)}`);
    } else if (allDay) {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(allDay)}`);
      const next = new Date(Date.parse(`${allDay}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      lines.push(`DTEND;VALUE=DATE:${icsDate(next)}`);
    }
    lines.push(foldIcs(`SUMMARY:${icsEscape(`${planKindLabels[item.kind]} · ${item.title}`)}`));
    if (item.place) lines.push(foldIcs(`LOCATION:${icsEscape(item.place)}`));
    const description = [item.place ? `地点：${item.place}` : '', includeNotes && item.note ? `备注：${item.note}` : '', '规划草稿 · 非正式行程，请向预订渠道确认'].filter(Boolean).join('\n');
    lines.push(foldIcs(`DESCRIPTION:${icsEscape(description)}`));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return { text: lines.join('\r\n') + '\r\n', effective, skipped };
}
