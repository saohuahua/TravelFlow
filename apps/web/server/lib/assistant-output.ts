const limit = 16_000;
const sentenceEnd = /[。！？\n]|[.!?](?=\s)/gu;
const confidential = /\b(?:authorization|cookie|api[_ -]?key|private[_ -]?reasoning|system[_ -]?prompt)\s*[:=]|\b(?:sk|bearer)[ -][a-z\d_-]{8,}|<\/?(?:think|analysis|system)\b|BEGIN [A-Z ]+PRIVATE KEY/i;

/** Hold each sentence until the projection can inspect it across provider chunks. */
export function publicAssistantOutput(publish: (text: string) => boolean) {
  let pending = '';
  let visible = '';
  let received = false;
  let sealed = false;
  function write(text: string) {
    if (!text || confidential.test(text)) return false;
    const safe = (visible ? text : text.trimStart())
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .slice(0, limit - visible.length).replace(/[\ud800-\udbff]$/, '');
    if (!safe || !publish(safe)) return false;
    visible += safe;
    return true;
  }
  return {
    push(chunk: string) {
      received ||= Boolean(chunk);
      if (sealed || visible.length >= limit) return false;
      pending += chunk;
      if (pending.length > limit) { pending = ''; sealed = true; return false; }
      let end = 0;
      for (const match of pending.matchAll(sentenceEnd)) end = match.index + match[0].length;
      if (!end) return false;
      const segment = pending.slice(0, end);
      // Incomplete link or markup stays plain until a later chunk closes it.
      if (segment.lastIndexOf('[') > segment.lastIndexOf(']') || segment.lastIndexOf('<') > segment.lastIndexOf('>')) return false;
      pending = pending.slice(end);
      return write(segment);
    },
    finish(fullText: string) {
      if (!sealed) write(received ? pending : fullText);
      return visible.trim();
    },
  };
}
