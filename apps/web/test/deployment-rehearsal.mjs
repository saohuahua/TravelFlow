// Loopback only. Exercise the same HTTPS client as staging without touching real volumes.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { launchBuiltServer } from './built-server.mjs';

const execute = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(),'travelflow-https-'));
const upstream = 'http://127.0.0.1:4256';
const cert = join(dir,'loopback.pem');
const key = join(dir,'loopback.key');
const state = join(dir,'capture.json');
const database = root => join(root,'demo.sqlite');
const attachments = root => join(root,'attachments');
function checkVolume(root) {
  using db = new DatabaseSync(database(root),{readOnly:true});
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}
let proxy, stop;
try {
  const config = join(dir,'openssl.cnf');
  await writeFile(config,'[req]\ndistinguished_name=dn\n[dn]\n');
  await execute('openssl',['req','-config',config,'-x509','-nodes','-newkey','rsa:2048','-days','1','-subj','/CN=127.0.0.1',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{windowsHide:true});
  proxy = createServer({key:await readFile(key),cert:await readFile(cert)},(incoming,outgoing) => {
    const backend = request(upstream,{path:incoming.url,method:incoming.method,
      headers:{...incoming.headers,'x-forwarded-proto':'https'}},response => {
      outgoing.writeHead(response.statusCode,response.headers);
      response.on('error',() => outgoing.destroy());
      response.pipe(outgoing);
    });
    backend.on('error',() => outgoing.destroy());
    outgoing.on('close',() => backend.destroy());
    incoming.pipe(backend);
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  const origin = 'https://127.0.0.1:' + proxy.address().port;
  const start = (root, demo) => launchBuiltServer(upstream,{
    NUXT_DEMO_DATABASE:database(root), NUXT_DEMO_ATTACHMENTS:attachments(root), NUXT_DEMO_ORIGIN:origin,
    NUXT_DEMO_ENABLED:String(demo), NUXT_PROBE_ENABLED:'false', NUXT_DEMO_TEST_ACCOUNTS:'false',
    NUXT_DEMO_SHOWCASE:'false', NUXT_TRIP_MODE:'mock', NUXT_POLICY_MODE:'mock', NUXT_RECEIPT_MODE:'mock',
  });
  async function probe(phase) {
    const script = fileURLToPath(new URL('./deployment-smoke.mjs',import.meta.url));
    const {stdout} = await execute(process.execPath,[script,phase,origin,state],{
      windowsHide:true,timeout:60000,env:{...process.env,NODE_EXTRA_CA_CERTS:cert,NODE_TLS_REJECT_UNAUTHORIZED:'1'},
    });
    const {stateFile, ...result} = JSON.parse(stdout);
    console.log({scope:'loopback',...result});
  }
  stop = await start(dir,true);
  await probe('capture');
  await stop();
  checkVolume(dir);
  const copy = join(dir,'restored');
  await mkdir(copy);
  {
    using source = new DatabaseSync(database(dir),{readOnly:true});
    await backup(source,database(copy));
  }
  await cp(attachments(dir),attachments(copy),{recursive:true});
  for (const root of [dir, copy]) {
    stop = await start(root,true);
    await probe('restore');
    await stop();
    checkVolume(root);
    console.log(root === dir ? 'Restart verified' : 'Separate backup verified', 'WAL, integrity and foreign keys OK');
  }
  stop = await start(join(dir,'closed'),false);
  await probe('production');
} finally {
  proxy?.close();
  proxy?.closeAllConnections();
  await stop?.();
  await rm(dir,{recursive:true,force:true});
}
