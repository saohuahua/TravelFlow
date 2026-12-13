import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { indexTokens } from '@travelflow/ai-core/policy/retrieval';
import type { KnowledgeDocument, KnowledgeMatch, KnowledgeResults } from '@travelflow/shared/policy';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';
import { writeOnce } from './demo-repository';
import type { KnowledgeFile } from './knowledge-files';

type Row = Omit<KnowledgeDocument, 'downloadUrl'>;
const fields = 'id, name, format, added_at AS addedAt, source_url AS sourceUrl';
const ownedBy = 'tenant_id = ? AND actor_id = ?';
const project = (row: Row): KnowledgeDocument => ({ ...row, downloadUrl: '/api/knowledge/' + row.id });
const stopWords = new Set('这个 那个 什么 如何 怎么 怎么办 请问 可以 是否 需要 办理 有哪些 哪些 什么样'.split(' '));
const tokens = (text: string) => indexTokens(text.replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, ''));

function splitText(text: string) {
  const chars = Array.from(text);
  const max = 650;
  const chunks = [];
  for (let start = 0; start < chars.length;) {
    const end = Math.min(start + max, chars.length);
    const window = chars.slice(start, end);
    const boundary = window.map((char) => /[\n。！？；]/u.test(char)).lastIndexOf(true);
    const length = end === chars.length || boundary < max / 2 ? window.length : boundary + 1;
    chunks.push(window.slice(0, length).join('').trim());
    if (start + length === chars.length) break;
    start += length - 65;
  }
  return chunks.filter(Boolean);
}

export function addKnowledge(db: DatabaseSync, scope: Scope, key: string, file: KnowledgeFile) {
  const owner = [scope.tenantId, scope.actorId] as const;
  const { hash, name, format, sourceUrl } = file;
  const fingerprint = { hash, name, format, sourceUrl };
  const chunks = file.sections.flatMap(({ locator, text }) => splitText(text).map((part) => {
    const terms = tokens(part).join(' ');
    return { locator, text: part, terms };
  })).filter(({ terms }) => terms.length > 0);
  if (!chunks.length) fail(422, 'KNOWLEDGE_EMPTY', '文件中没有可检索的正文');
  const outcome = writeOnce(db, scope, 'knowledge.upload', key, fingerprint, () => {
    const existing = db.prepare('SELECT ' + fields + ' FROM knowledge_documents WHERE ' + ownedBy + ' AND content_hash = ?').get(...owner, hash);
    if (existing) return { document: project(existing as Row), duplicate: true };
    const count = db.prepare('SELECT count(*) AS total FROM knowledge_documents WHERE ' + ownedBy).get(...owner)?.total;
    if (Number(count) >= 24) fail(422, 'KNOWLEDGE_LIMIT', '每个知识库最多保存 24 份文档');
    const id = randomUUID();
    const addedAt = new Date().toISOString();
    db.prepare('INSERT INTO knowledge_documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, ...owner, name, format, hash, file.bytes, sourceUrl, addedAt);
    const add = db.prepare('INSERT INTO knowledge_chunks (document_id, ordinal, locator, text) VALUES (?, ?, ?, ?)');
    const index = db.prepare('INSERT INTO knowledge_fts (rowid, terms) VALUES (?, ?)');
    for (const [ordinal, { locator, text, terms }] of chunks.entries()) {
      index.run(add.run(id, ordinal, locator, text).lastInsertRowid, terms);
    }
    return { document: project({ id, name, format, sourceUrl, addedAt }), duplicate: false };
  });
  return { ...outcome.value, duplicate: outcome.value.duplicate || !outcome.created };
}

export function searchKnowledge(db: DatabaseSync, scope: Scope, query: string): KnowledgeResults {
  const owner = [scope.tenantId, scope.actorId] as const;
  const documents = (db.prepare('SELECT ' + fields + ' FROM knowledge_documents WHERE ' + ownedBy + ' ORDER BY added_at DESC, id')
    .all(...owner) as Row[]).map(project);
  const words = tokens(query).filter((word) => word.length > 1 && !stopWords.has(word)).slice(0, 50);
  if (!words.length) return { documents, matches: [] };
  const phrase = words.map((word) => '"' + word + '"').join(' OR ');
  const matches = db.prepare('SELECT c.document_id || \':\' || c.ordinal AS id, c.document_id AS documentId, c.locator, c.text'
    + ' FROM knowledge_fts JOIN knowledge_chunks c ON c.rowid = knowledge_fts.rowid'
    + ' JOIN knowledge_documents d ON d.id = c.document_id'
    + ' WHERE d.tenant_id = ? AND d.actor_id = ? AND knowledge_fts MATCH ?'
    + ' ORDER BY bm25(knowledge_fts), c.rowid LIMIT 8').all(...owner, phrase) as unknown as KnowledgeMatch[];
  return { documents, matches };
}

export function knowledgeOriginal(db: DatabaseSync, scope: Scope, id: string) {
  const row = db.prepare('SELECT name, format, original FROM knowledge_documents WHERE ' + ownedBy + ' AND id = ?')
    .get(scope.tenantId, scope.actorId, id);
  if (!row) fail(404, 'KNOWLEDGE_NOT_FOUND', '未找到该文档');
  return row as Pick<Row, 'name' | 'format'> & { original: Uint8Array };
}
