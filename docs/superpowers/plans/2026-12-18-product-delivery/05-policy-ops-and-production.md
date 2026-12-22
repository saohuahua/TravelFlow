# 05 · 制度发布流、真实票据评测与生产上线（Track B）

> **Goal:** 让制度负责人能在线编辑、沙盒试算并正式发布企业制度版本；完成真实脱敏票据/扫描件评测；建立容器化部署、备份恢复与真机上线验收档案。

**前置依赖:** 需制度负责人确认正式制度正本及 D4 外发范围、获授权脱敏票面样本集、目标 Linux 主机/持久卷与验收域名证书。

---

## A. 正式制度发布后台（Policy Publishing Lifecycle）

- [ ] **版本状态机与迁移**（`apps/web/server/demo-migrations/029-policy-publishing-and-retention.sql`）：
  - 为制度版本与 Rule DSL 增加 `status: 'draft' | 'review' | 'published' | 'archived'` 与 `publishedBy`、`publishedAt`。
  - 仅 `published` 且在有效期 `[effectiveFrom, effectiveTo)` 内的版本可被员工 `/ask`、行程变更 `policy` 节点与正式报销预检读取；历史已冻结业务快照仍永久绑定当时版本，不受新版本发布回溯改写。
- [ ] **发布前强制沙盒门禁**（`apps/web/server/api/policies/publish.post.ts`、`app/pages/policies.vue`）：
  - 管理员编辑新版本规则或 Markdown 原文后，必须先经过一次确定性沙盒对比试算（产出新旧超标率与影响摘要），经复核确认后于单事务内写入发布版本并同步更新 FTS5 / 向量索引版本号。

## B. 扫描件 OCR 管线与真实脱敏资料评测（D4 / D7）

- [ ] **扫描件 PDF OCR 适配**（`apps/web/server/lib/pdf-text.ts`、`packages/ai-core/src/receipt/extract.ts`）：对无内嵌文本层的 PDF 页面按页渲染或抽图走受控 OCR / VLM 通道（遵循页数上限与 D4 授权开关），保留页码定位并返回员工核对，解决当前扫描件 PDF 只能拒收的缺口。
- [ ] **真实脱敏数据集验收**（`packages/eval/`、`docs/pilot-acceptance.md`）：
  - 收集企业授权并脱敏的真实差旅制度文档 + 真实混合票面（含清晰、反光、折叠、电子行程单、聚合打车水单）。
  - 在隔离环境分别运行 `NUXT_TRIP_MODE=live`、`NUXT_POLICY_MODE=live`、`NUXT_RECEIPT_MODE=live` 评测，真实记录 **Live 有效覆盖率、字段级准确率、引用支持率、P50/P95 时延与单轮成本**，与企业负责人共同签署发布阈值。

## C. 容器化交付、备份容灾与数据留存

- [ ] **标准化容器构建与部署清单**（仓库根目录 `Dockerfile`、`docker-compose.prod.yml` 或部署模版）：
  - 锁定 Node `24.19.0` 基础镜像、非 root 运行用户、只读根文件系统 + 独立挂载 `/data/sqlite` 与 `/data/attachments` 持久卷。
  - 配置反向代理（Nginx/Caddy）模板：明确关闭 SSE 路径缓存与响应缓冲（`proxy_buffering off`）、转发 `Last-Event-ID`、`Host` 与 `X-Forwarded-Proto`，读取超时 `>= 60s`。
- [ ] **备份恢复与留存清理作业**（`apps/web/server/lib/maintenance.ts`）：
  - 提供独立 CLI / 定时作业：利用 SQLite `VACUUM INTO` 或在线备份 API 生成一致性数据库副本并同步校验 `PRAGMA integrity_check` 与附件目录校验和。
  - 按企业合规确定的留存期（D5/D7）定期清理过期 SSE 热事件与已脱敏超期临时产物，正式账单与审计日志按法定年限归档保护。

## D. 上线前最终验收（Production Gate）

- [ ] 执行 [deployment-verification.md](../../../deployment-verification.md) 全套流程：
  - 目标主机执行 `pnpm install --frozen-lockfile && pnpm build` + 探针验证（`probes.test.mjs`、`build-boundaries.test.mjs`、`run-budget.probe.mjs`）。
  - 验收 HTTPS 域名执行 `deployment-smoke.mjs capture` → 重启进程/容器 → `restore` → 数据库 `WAL / integrity_check / foreign_key_check` 三项校验。
  - 正式生产入口按部署策略关闭演示快捷开关（`NUXT_DEMO_TEST_ACCOUNTS=false`、`NUXT_PROBE_ENABLED=false`；演示登录开关依据受控认证方案配置），执行 `deployment-smoke.mjs` 对应入口校验。
- [ ] 真机与移动容器验收：在 iOS 与 Android 真机移动浏览器及目标容器内打开生产/验收域名，确认安全区、软键盘弹起、拍照上传、下载导出（PDF/DOCX/ICS）与断网重连均正常，结果回填 [TASKS.md](../../../../TASKS.md) 第 0 节。
