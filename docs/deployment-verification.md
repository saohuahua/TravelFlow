# 目标部署与 HTTPS 代理验证

这份流程用同一提交的 Nitro 产物分别验证目标主机、持久卷和 HTTPS 入口。通过条件与外部依赖记录在 [TASKS.md](../TASKS.md)。

<a id="local-rehearsal"></a>

## 本机隔离演练

在仓库根目录使用已锁定的 Node 和 pnpm，确保 OpenSSL 1.1.1 或更新版本在 PATH 中，回环端口 4256 可用。

```sh
pnpm build
node apps/web/test/deployment-rehearsal.mjs
```

脚本创建临时目录、单日回环证书和随机端口 HTTPS 代理。仅在探测子进程信任此证书，保留 TLS 校验。复用下方 deployment-smoke 的三个模式。先用合成数据 capture，停进程后通过 SQLite backup 和附件复制建立独立副本。分别用原目录和副本启动新进程并 restore，逐次核验待审快照、附件、WAL、完整性和外键。最后在关闭演示和探针的本机实例上执行 production。结束后清理临时文件。日志中 scope 为 loopback，仅证明本机行为。

目标环境的验收记录还需包含部署提交、主机与架构、代理和域名、持久卷、重启方式、备份位置与恢复结果。真机浏览器、企微和飞书分别记录登录回跳、Cookie、安全区、软键盘与断网重连。不得将临时证书或演示库用于正式环境。

## 在目标主机验证构建

登记部署提交、系统与架构、验收域名、代理所在节点、应用运行账号，以及 SQLite 和附件的持久目录。验证使用独立演示库与合成附件。

```sh
git rev-parse HEAD
node --version                       # v24.19.0
pnpm --version                       # 12.8.1
pnpm install --frozen-lockfile
pnpm build
node --test apps/web/test/probes.test.mjs apps/web/test/build-boundaries.test.mjs
node --test apps/web/test/run-budget.probe.mjs
```

锁定安装、构建和探针应退出码为 0。探针在目标机确认 Pi 工具调用、SQLite WAL/FTS5、短事务及 Promptfoo 子进程隔离。独立的运行预算探针约需一分钟。保留 Node、pnpm、SQLite 版本和命令结果。若发布包提供控制台 Eval，在相同部署目录另跑一次 Mock，核对 `packages/eval` 的白名单子进程入口可以启动。

## 经 HTTPS 验证验收实例

使用限制访问的验收域名。下面是 TLS 代理和 Nitro 在同一台主机时，从仓库根目录启动的示例。先由该实例的运行账号准备示例中两个可写持久目录，再按实际主机替换路径。若代理与 Nitro 分开部署，绑定地址以它们之间的私网链路为准。

```sh
export NITRO_HOST=127.0.0.1 NITRO_PORT=3000
export NUXT_DEMO_ENABLED=true NUXT_DEMO_TEST_ACCOUNTS=false NUXT_PROBE_ENABLED=false
export NUXT_TRIP_MODE=mock NUXT_POLICY_MODE=mock NUXT_RECEIPT_MODE=mock
export NUXT_DEMO_ORIGIN=https://travelflow-staging.example.com
export NUXT_DEMO_DATABASE=/srv/travelflow-verify/data/demo.sqlite
export NUXT_DEMO_ATTACHMENTS=/srv/travelflow-verify/attachments
node apps/web/.output/server/index.mjs
```

代理需发送可信的外部 Host 与 HTTPS 转发协议，并把客户端 `Last-Event-ID` 传给 Nitro。对流式响应立即转发数据，禁用缓存、响应缓冲和压缩，读空闲超时大于 15 秒心跳。使用正式验证 URL 和受信证书。

在第二个终端运行，并选择新的本地证据文件。脚本会创建一笔演示待审动作和一份合成附件。

```sh
ORIGIN=https://travelflow-staging.example.com
node apps/web/test/deployment-smoke.mjs capture "$ORIGIN" evidence.json
# 用目标进程管理器重启这一验收实例，保持同一 SQLite 文件和附件卷
node apps/web/test/deployment-smoke.mjs restore "$ORIGIN" evidence.json
```

- `capture` 验证 TLS、Secure/HttpOnly/SameSite 登录 Cookie、不同 Origin 的写请求被拒绝、匿名 API/SSE/附件访问被拒绝、SSE 禁缓存与压缩、首帧即时到达、约 15 秒无编号心跳和游标补发。
- `restore` 通过重新登录核对同一待审 Run 的快照哈希与事件水位、附件下载的内容哈希。保留脚本输出与证据文件。输出只含状态、耗时和演示资源标识及哈希。
- 重启后从目标持久卷上的数据库额外运行 `PRAGMA journal_mode`、`PRAGMA integrity_check` 和 `PRAGMA foreign_key_check`，分别记录 `wal`、`ok` 和零行。备份与恢复在独立验收副本走一次，再记录正式卷的备份和保留口径。
- 使用真实移动浏览器访问验收域名，验证登录后会话、软键盘、安全区和断网重连。企微和飞书分别验收。

目标机可用同一版本的 Node 只读检查实际卷：

```sh
node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

using db = new DatabaseSync(process.env.NUXT_DEMO_DATABASE, { readOnly: true });
assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
console.log('SQLite volume: WAL, integrity and foreign keys verified');
JS
```

## 生产入口检查

目标生产实例保留 `NUXT_PROBE_ENABLED=false`、`NUXT_DEMO_ENABLED=false`、`NUXT_DEMO_TEST_ACCOUNTS=false`。从外部使用正式域名运行下面的只读检查。它核对健康检查、匿名授权、演示登录关闭和探针关闭。对包含真实数据的正式入口使用该模式。

```sh
node apps/web/test/deployment-smoke.mjs production https://travelflow.example.com
```

记录每步的验收 URL、代理类型、命令结果及待验证项。验收域名的 `capture` 和 `restore` 证据应来自将用于正式环境的代理配置。
