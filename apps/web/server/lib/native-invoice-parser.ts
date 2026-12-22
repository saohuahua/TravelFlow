import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { parseNativeInvoiceFromTagMap, type XmlTagMap } from '@travelflow/ai-core/receipt/native-invoice';
import type { ReceiptExtraction } from '@travelflow/shared/receipt';

const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_XML_BYTES = 2 * 1024 * 1024;

/** Safely parse XML using saxes streaming parser (blocks DTD/entity expansion). */
export function extractXmlTagsSafe(xml: string): XmlTagMap {
  const parser = new SaxesParser({ xmlns: false });
  const map: XmlTagMap = new Map();
  const stack: string[] = [];
  let textBuf = '';
  parser.on('doctype', () => {
    throw new Error('Unexpected XML doctype');
  });
  parser.on('opentag', (tag) => {
    const local = tag.name.includes(':') ? tag.name.split(':').at(-1)! : tag.name;
    stack.push(local.trim().toLowerCase());
    textBuf = '';
  });
  parser.on('text', (value) => {
    textBuf += value;
  });
  parser.on('closetag', () => {
    const key = stack.pop();
    const val = textBuf.trim();
    if (key && val && val.length <= 240) {
      const list = map.get(key) ?? [];
      if (list.length < 24) list.push(val);
      map.set(key, list);
    }
    textBuf = '';
  });
  parser.write(xml).close();
  return map;
}

export function isOfdArchive(bytes: Buffer): boolean {
  if (bytes.length < 30 || bytes.subarray(0, 4).toString('hex') !== '504b0304') return false;
  try {
    const probe = unzipSync(new Uint8Array(bytes), {
      filter: ({ name, originalSize }) => {
        if (originalSize > MAX_XML_BYTES) return false;
        return /^OFD\.xml$/i.test(name) || /\.xml$/i.test(name);
      },
    });
    const keys = Object.keys(probe);
    return keys.some((k) => /^OFD\.xml$/i.test(k) || /Doc_\d+\/Attachs\//i.test(k) || /original_invoice\.xml$/i.test(k) || /e_invoice/i.test(k));
  } catch {
    return false;
  }
}

export function isXmlInvoice(bytes: Buffer): boolean {
  try {
    const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096))).trimStart();
    if (!head.startsWith('<')) return false;
    return /^(<\?xml\b|<EInvoice\b|<TaxInvoice\b|<Invoice\b|<Fp\b|<root\b|<ei:)/i.test(head);
  } catch {
    return false;
  }
}

export function parseXmlInvoiceBuffer(bytes: Buffer, fileName = ''): ReceiptExtraction {
  if (bytes.length > MAX_XML_BYTES) {
    return { status: 'failed', source: { mode: 'local', provider: 'native_xml', sourceKind: 'native_xml' }, errorCode: 'XML_TOO_LARGE' };
  }
  try {
    const xml = decoder.decode(bytes);
    const tags = extractXmlTagsSafe(xml);
    return parseNativeInvoiceFromTagMap(tags, xml, 'native_xml', fileName);
  } catch {
    return { status: 'failed', source: { mode: 'local', provider: 'native_xml', sourceKind: 'native_xml' }, errorCode: 'XML_UNREADABLE' };
  }
}

export function parseOfdInvoiceBuffer(bytes: Buffer, fileName = ''): ReceiptExtraction {
  try {
    const files = unzipSync(new Uint8Array(bytes), {
      filter: ({ name, originalSize }) => {
        if (originalSize > MAX_XML_BYTES) return false;
        return /\.xml$/i.test(name);
      },
    });
    const entries = Object.entries(files).sort(([a], [b]) => {
      const score = (name: string) => {
        if (/original_invoice|einvoice|invoice|fp/i.test(name)) return 0;
        if (/content|page/i.test(name)) return 1;
        if (/^ofd\.xml$/i.test(name)) return 2;
        return 3;
      };
      return score(a) - score(b);
    });
    if (!entries.length) {
      return { status: 'needs_review', source: { mode: 'local', provider: 'native_ofd', sourceKind: 'native_ofd' }, errorCode: 'OFD_NO_XML' };
    }
    const merged: XmlTagMap = new Map();
    const rawChunks: string[] = [];
    for (const [, content] of entries.slice(0, 12)) {
      let xml = '';
      try { xml = decoder.decode(content); } catch { continue; }
      rawChunks.push(xml);
      let tags: XmlTagMap;
      try { tags = extractXmlTagsSafe(xml); } catch { continue; }
      for (const [key, vals] of tags.entries()) {
        const list = merged.get(key) ?? [];
        for (const v of vals) {
          if (list.length < 24 && !list.includes(v)) list.push(v);
        }
        merged.set(key, list);
      }
    }
    return parseNativeInvoiceFromTagMap(merged, rawChunks.join('\n'), 'native_ofd', fileName);
  } catch {
    return { status: 'failed', source: { mode: 'local', provider: 'native_ofd', sourceKind: 'native_ofd' }, errorCode: 'OFD_UNREADABLE' };
  }
}
