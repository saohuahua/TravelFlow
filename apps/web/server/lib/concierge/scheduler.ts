import type { DatabaseSync } from 'node:sqlite';
import { runConciergeBatch } from './service';

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
let paused = false;
let activeDb: DatabaseSync | null = null;
let lastTickAt: string | null = null;
let lastError: string | null = null;
let inFlight: Promise<void> | null = null;

const DEFAULT_INTERVAL_MS = 30_000;

export function getConciergeSchedulerStatus() {
  return {
    running,
    paused,
    lastTickAt,
    lastError,
  };
}

export function startConciergeScheduler(db: DatabaseSync, intervalMs = DEFAULT_INTERVAL_MS) {
  if (running) return;
  activeDb = db;
  running = true;
  paused = false;
  lastError = null;
  timer = setInterval(() => {
    void wakeConciergeScheduler();
  }, intervalMs);
  timer.unref?.();
}

export function pauseConciergeScheduler() {
  paused = true;
}

export function resumeConciergeScheduler() {
  paused = false;
  void wakeConciergeScheduler();
}

export async function wakeConciergeScheduler() {
  if (!running || paused || !activeDb || inFlight) return;
  inFlight = (async () => {
    try {
      await runConciergeBatch(activeDb!);
      lastTickAt = new Date().toISOString();
      lastError = null;
    } catch {
      lastError = new Date().toISOString();
      console.error('TravelFlow concierge scheduler tick failed');
    } finally {
      inFlight = null;
    }
  })();
  await inFlight;
}

export async function stopConciergeScheduler() {
  running = false;
  paused = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (inFlight) {
    await inFlight;
  }
  activeDb = null;
}
