import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const output = new URL('../.output/', import.meta.url);

async function checkBundle(directory, forbidden, fileType = /\.(?:[cm]?js|json)$/) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && fileType.test(entry.name));
  assert.ok(files.length > 0, `Missing built output in ${directory}`);
  for (const entry of entries) assert.doesNotMatch(entry.name, forbidden);
  for (const entry of files) {
    const source = await readFile(join(entry.parentPath, entry.name), 'utf8');
    const marker = source.match(forbidden)?.[0];
    assert.equal(marker, undefined, `Unexpected dependency marker in ${entry.name}`);
  }
}

test('browser bundles contain neither server packages nor credential configuration', async () => {
  await checkBundle(fileURLToPath(new URL('public/_nuxt/', output)),
    /['"`]node:[\w/]+|@earendil-works|promptfoo|DEEPSEEK_API_KEY|DASHSCOPE_API_KEY|NUXT_PROBE_EVAL_TOKEN|NUXT_POLICY_API_KEY|policyApiKey/);
});

test('Nitro runtime excludes eval implementation and database ORMs', async () => {
  await checkBundle(fileURLToPath(new URL('server/', output)),
    /promptfoo|@travelflow\/eval|packages\/eval\/src|drizzle-orm|@prisma\/client/);
});
