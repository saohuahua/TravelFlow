import { strToU8, zipSync } from 'fflate';
import type { DatabaseSync } from 'node:sqlite';
import { computeSettlementSplit } from '@travelflow/ai-core/receipt/ledger';
import type { ExportColumnKey, ExportTemplateView } from '@travelflow/shared/enterprise';
import type { ReceiptPrecheck } from '@travelflow/shared/receipt';
import type { FinanceIdentity } from './demo-identity';

export interface ApprovedExportRow {
  caseId: string;
  tripId: string;
  tripTitle: string;
  employeeName: string;
  department: string;
  approvedAt: string;
  totalCompanyCostYuan: string;
  employeeReimburseYuan: string;
  corporateCardYuan: string;
  companyDirectYuan: string;
  accountCode: string;
  optionalMemo: string;
}

export function loadApprovedExportRows(
  db: DatabaseSync,
  actor: FinanceIdentity,
  accountCodes: Record<string, string>,
): ApprovedExportRow[] {
  const rows = db.prepare(`SELECT c.id, c.trip_id, t.title AS trip_title, p.name AS employee_name, p.department,
      c.updated_at, s.precheck_json
    FROM demo_reimbursements c
    JOIN demo_trips t ON t.tenant_id = c.tenant_id AND t.id = c.trip_id
    JOIN demo_people p ON p.tenant_id = c.tenant_id AND p.actor_id = c.actor_id
    JOIN demo_reimbursement_snapshots s ON s.case_id = c.id AND s.number = c.snapshot_no
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    WHERE c.tenant_id = ? AND f.actor_id = ? AND c.status = 'approved'
    ORDER BY c.updated_at DESC LIMIT 500`).all(actor.tenantId, actor.actorId) as Record<string, unknown>[];

  const fmt = (fen: number) => (fen / 100).toFixed(2);
  return rows.map((row) => {
    const precheck = JSON.parse(String(row.precheck_json)) as ReceiptPrecheck;
    const settlement = precheck.settlement ?? computeSettlementSplit(precheck.events);
    const primaryCat = precheck.events[0]?.category ?? 'hotel';
    return {
      caseId: String(row.id),
      tripId: String(row.trip_id),
      tripTitle: String(row.trip_title),
      employeeName: String(row.employee_name),
      department: String(row.department),
      approvedAt: String(row.updated_at),
      totalCompanyCostYuan: fmt(settlement.totalCompanyCostFen),
      employeeReimburseYuan: fmt(settlement.employeeReimburseFen),
      corporateCardYuan: fmt(settlement.corporateCardFen),
      companyDirectYuan: fmt(settlement.companyDirectFen),
      accountCode: accountCodes[primaryCat] ?? '6602.99',
      optionalMemo: '',
    };
  });
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function renderExportCsv(template: Pick<ExportTemplateView, 'columns'>, rows: readonly ApprovedExportRow[]): Buffer {
  const header = template.columns.map((c) => escapeCsvCell(c.header)).join(',');
  const lines = rows.map((row) =>
    template.columns.map((c) => escapeCsvCell(row[c.key as ExportColumnKey] ?? '')).join(','),
  );
  // UTF-8 BOM so Excel opens Chinese characters cleanly
  return Buffer.from(`\uFEFF${[header, ...lines].join('\r\n')}\r\n`, 'utf8');
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function colRef(index: number): string {
  let n = index + 1;
  let ref = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    ref = String.fromCharCode(65 + rem) + ref;
    n = Math.floor((n - 1) / 26);
  }
  return ref;
}

/** Generate minimal standards-compliant OOXML .xlsx using fflate (zero extra dependencies). */
export function renderExportXlsx(template: Pick<ExportTemplateView, 'columns' | 'name'>, rows: readonly ApprovedExportRow[]): Uint8Array {
  const sheetRows: string[] = [];
  const pushRow = (rowIdx: number, values: string[]) => {
    const cells = values.map((val, colIdx) => {
      const ref = `${colRef(colIdx)}${rowIdx}`;
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(safe)}</t></is></c>`;
    }).join('');
    sheetRows.push(`<row r="${rowIdx}">${cells}</row>`);
  };
  pushRow(1, template.columns.map((c) => c.header));
  rows.forEach((row, idx) => {
    pushRow(idx + 2, template.columns.map((c) => row[c.key as ExportColumnKey] ?? ''));
  });

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows.join('')}</sheetData></worksheet>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${escapeXml(template.name.slice(0, 28) || 'Export')}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml),
  });
}
