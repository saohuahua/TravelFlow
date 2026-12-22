import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
let running = false;

export default defineEventHandler(async (event) => {
  const token = requireProbeEval(event);
  if (getRequestHeader(event, 'transfer-encoding') || Number(getRequestHeader(event, 'content-length') ?? 0) !== 0) {
    throw createError({ statusCode: 400 });
  }
  if (running) throw createError({ statusCode: 409 });
  const port = event.node.req.socket.localPort;
  if (!port) throw createError({ statusCode: 503 });

  running = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'travelflow-eval-'));
    await execute(process.execPath, [resolve('packages/eval/probe.mjs')], {
      cwd: directory,
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH ?? '',
        TEMP: directory,
        TMP: directory,
        TRAVELFLOW_PROBE_ORIGIN: `http://127.0.0.1:${port}`,
        TRAVELFLOW_PROBE_TOKEN: token,
        PROMPTFOO_CONFIG_DIR: directory,
        PROMPTFOO_DISABLE_TELEMETRY: '1',
        PROMPTFOO_DISABLE_SHARING: '1',
      },
      timeout: 45_000,
      maxBuffer: 128 * 1024,
      windowsHide: true,
    });
    return JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'));
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Eval probe child failed' });
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      running = false;
    }
  }
});
