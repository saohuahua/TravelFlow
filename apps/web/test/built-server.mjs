import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url));

export async function launchBuiltServer(origin, env = {}) {
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, NITRO_HOST: '127.0.0.1', NITRO_PORT: new URL(origin).port, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const closed = once(child, 'close');
  if (process.env.DEBUG_BUILT_SERVER) {
    child.stdout.on('data', (chunk) => process.stdout.write(`[server ${new URL(origin).port}] ${chunk}`));
    child.stderr.on('data', (chunk) => process.stdout.write(`[server ${new URL(origin).port} ERR] ${chunk}`));
    closed.then(([code, signal]) => process.stdout.write(`[server ${new URL(origin).port}] closed code=${code} signal=${signal}\n`)).catch(() => {});
  }
  let shutdown = false;
  const stop = async () => {
    if (!shutdown) {
      shutdown = true;
      child.kill();
    }
    await closed;
  };
  try {
    // Wait for this process to listen rather than accepting a stale server at the same port.
    await Promise.race([
      once(child.stdout, 'data'),
      closed.then(([code]) => { throw new Error(`Built Nitro exited with code ${code}`); }),
      delay(15000, undefined, { ref: false }).then(() => { throw new Error('Built Nitro startup timed out'); }),
    ]);
    const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Built Nitro health returned ${response.status}`);
    await response.arrayBuffer();
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}

export default async function globalSetup(config) {
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-browser-'));
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    const stop = await launchBuiltServer(config.projects[0].use.baseURL, {
      NUXT_PROBE_ENABLED: 'true', NUXT_DEMO_ENABLED: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
    });
    return async () => { try { await stop(); } finally { await cleanup(); } };
  } catch (cause) { await cleanup(); throw cause; }
}
