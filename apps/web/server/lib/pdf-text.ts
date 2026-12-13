type PdfText = { pages: { page: number; text: string }[] }
  | { code: 'PDF_PAGE_LIMIT' | 'PDF_TEXT_LIMIT' | 'PDF_IMAGE_PAGE' | 'PDF_UNREADABLE' };

export async function readPdfText(bytes: Uint8Array, maxPages: number, maxText: number): Promise<PdfText> {
  try {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { useWorkerFetch: false, useSystemFonts: false, stopAtErrors: true });
    try {
      if (pdf.numPages > maxPages) return { code: 'PDF_PAGE_LIMIT' };
      const pages = [];
      let length = 0;
      for (let page = 1; page <= pdf.numPages; page++) {
        const data = await (await pdf.getPage(page)).getTextContent();
        const text = data.items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
        length += text.length;
        if (length > maxText) return { code: 'PDF_TEXT_LIMIT' };
        pages.push({ page, text });
      }
      return pages.some(({ text }) => text.trim()) ? { pages } : { code: 'PDF_IMAGE_PAGE' };
    } finally { await pdf.loadingTask.destroy(); }
  } catch { return { code: 'PDF_UNREADABLE' }; }
}
