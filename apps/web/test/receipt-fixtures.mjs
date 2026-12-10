export function receiptPdf(lines) {
  const content = `BT /F1 12 Tf 14 TL 40 735 Td ${lines.map((line) => `(${line}) Tj T*`).join('\n')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(file);
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = Buffer.byteLength(file);
  file += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(`${file}trailer\n<< /Root 1 0 R /Size ${offsets.length + 1} >>\nstartxref\n${start}\n%%EOF\n`);
}

export const receiptText = (kind, amount, date, refs = '') => `Type: ${kind}\nDate: ${date}\nAmount: ${amount}\n${refs}`;
export const smallPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0rcAAAAASUVORK5CYII=', 'base64');

export function eightReceipts() {
  return [
    ['air.txt', 'flight order', '1200', '2026-12-02', 'Order: AIR-1\nRoute: Shanghai-Shenzhen\nClass: economy'],
    ['air-pay.txt', 'payment', '1200', '2026-12-02', 'Order: AIR-1\nPayment ref: PAY-1'],
    ['air-change.txt', 'flight change', '350', '2026-12-02', 'Order: AIR-1\nDocument ref: EX-1'],
    ['hotel.txt', 'hotel order', '900', '2026-12-01', 'Checkout: 2026-12-03\nOrder: HOTEL-1'],
    ['hotel-invoice.pdf', 'hotel invoice', '900', '2026-12-03', 'Order: HOTEL-1\nDocument ref: INV-1'],
    ['hotel-pay.txt', 'payment', '900', '2026-12-03', 'Order: HOTEL-1\nPayment ref: PAY-2'],
    ['taxi.txt', 'taxi receipt', '60', '2026-12-02', 'Document ref: TX-1'],
    ['orphan.txt', 'unknown', '128', '2026-12-08', 'Document ref: UNK-1'],
  ].map(([name, ...parts]) => {
    const text = receiptText(...parts);
    const pdf = name.endsWith('.pdf');
    return { name, mimeType: pdf ? 'application/pdf' : 'text/plain', buffer: pdf ? receiptPdf(text.split('\n')) : Buffer.from(text) };
  });
}

export function receiptsForm(files) {
  const form = new FormData();
  for (const { name, mimeType, buffer } of files) form.append('files', new Blob([buffer], { type: mimeType }), name);
  return form;
}
