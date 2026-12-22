import { onScopeDispose, ref } from 'vue';

interface Playback {
  graphemes: string[];
  shown: number;
  complete: boolean;
  lastAt: number;
  settleBy?: number;
}

const BASE_RATE = 45;
const FAST_RATE = 180;
const BACKLOG_THRESHOLD = 80;
const SETTLE_MS = 180;

/**
 * 逐字播放只影响可见文本，不改动消息本身。
 * 每帧推进若干字素；已完成的消息在约 180ms 内追上最终文本。
 * 历史、回放与减少动态效果的场景直接显示全文。
 */
export function useStreamingText() {
  const played = ref<Record<string, string>>({});
  const tracks = new Map<string, Playback>();
  const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
    : null;
  const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
  let frame = 0;

  const split = (text: string): string[] => segmenter
    ? Array.from(segmenter.segment(text), part => part.segment)
    : Array.from(text);

  const paint = (id: string, track: Playback) => {
    played.value[id] = track.graphemes.slice(0, track.shown).join('');
  };

  const schedule = () => {
    if (frame || typeof requestAnimationFrame !== 'function') return;
    frame = requestAnimationFrame(tick);
  };

  const tick = (now: number) => {
    frame = 0;
    let running = false;
    for (const [id, track] of tracks) {
      const backlog = track.graphemes.length - track.shown;
      if (backlog <= 0) {
        if (track.complete) tracks.delete(id);
        continue;
      }
      running = true;
      const elapsed = Math.max(16, now - track.lastAt);
      track.lastAt = now;
      const rate = track.complete ? Math.max(BASE_RATE, backlog / (SETTLE_MS / 1000)) : backlog > BACKLOG_THRESHOLD ? FAST_RATE : BASE_RATE;
      const step = (track.settleBy !== undefined && now >= track.settleBy) || backlog >= 200
        ? backlog : Math.max(1, Math.floor((rate * elapsed) / 1000));
      track.shown = Math.min(track.graphemes.length, track.shown + step);
      paint(id, track);
      if (track.shown >= track.graphemes.length && track.complete) tracks.delete(id);
    }
    if (running) schedule();
  };

  const update = (id: string, text: string, options: { instant?: boolean; complete?: boolean } = {}) => {
    const { instant = false, complete = false } = options;
    if (instant || reducedMotion) {
      tracks.delete(id);
      played.value[id] = text;
      return;
    }
    const graphemes = split(text);
    const track = tracks.get(id);
    if (!track) {
      if (complete) {
        played.value[id] = text;
        return;
      }
      const fresh: Playback = { graphemes, shown: 0, complete, lastAt: performance.now() };
      tracks.set(id, fresh);
      paint(id, fresh);
      schedule();
      return;
    }
    track.graphemes = graphemes;
    track.shown = Math.min(track.shown, graphemes.length);
    track.complete = complete;
    if (complete && track.settleBy === undefined) track.settleBy = performance.now() + SETTLE_MS;
    track.lastAt = track.lastAt || performance.now();
    paint(id, track);
    schedule();
  };

  const flush = () => {
    for (const [id, track] of tracks) {
      track.shown = track.graphemes.length;
      paint(id, track);
    }
    tracks.clear();
  };

  const forget = (id: string) => {
    tracks.delete(id);
    delete played.value[id];
  };
  function clear() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    tracks.clear();
    played.value = {};
  }
  function onVisibility() { if (!document.hidden) flush(); }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  onScopeDispose(() => {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    clear();
  });

  return { played, update, flush, forget, clear };
}
