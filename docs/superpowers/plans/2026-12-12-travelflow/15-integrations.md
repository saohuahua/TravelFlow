# 外部通知、日历变化与真实环境验收 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 外部系统不可用时本地审批仍然可靠；日程变化只能触发待核对建议。

**Architecture:** 先复核现有生产门槛。确有外发需求才在单实例 SQLite 事务中写待投递记录。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 TASKS §0，SPEC §2、§6、§8，docs/deployment-verification.md。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D6 逐渠道批准后才接外部读写。无目标主机可做隔离环境准备，不声明生产验收。真实订改签、支付、税务验真不进入执行队列。

---

## P2 · 业务价值与选择

避免“财务已经批准，但员工没收到通知”引发重复咨询。区分业务成功、消息投递和用户阅读三件事。

当前页面同步用 01 的定向重读。仅跨进程、跨服务时引入 Outbox。单实例先使用本地持久队列，不为站内刷新增加 Redis、WebSocket 或独立消息中间件。

## 文件与职责

- `apps/web/test/deployment-smoke.mjs`、`docs/deployment-verification.md` 是现有部署入口。
- 获准后在 `apps/web/server/demo-migrations` 新增下一顺序号的 notification-outbox.sql；新增 `apps/web/server/lib/notification-outbox.ts`、`apps/web/server/plugins/notification-worker.ts` 和 `apps/web/test/notification-outbox.test.mjs`。
- `apps/web/server/lib/trip-actions.ts`、`apps/web/server/lib/reimbursements.ts` 在正式提交事务内登记；`apps/web/app/pages/auth.vue` 验证企业容器。

## 实现路径

### 先验环境边界

沿用部署手册的 capture、进程重启、restore 和生产入口探测。记录目标主机、卷和验收域名，核对 SSE 无缓冲、心跳、游标续传、待审快照、附件哈希、WAL 和备份恢复。企微及飞书分别验证身份回跳、安全区、Cookie 与软键盘。生产默认关闭演示身份与探针。

- [x] 本机回环 HTTPS 与临时 SQLite、附件目录完成采集、进程重启、独立备份恢复、关闭演示与探针的入口验证。见[演练命令](../../../deployment-verification.md#local-rehearsal)。
- [ ] 目标主机、正式代理和持久卷、真机浏览器、企微与飞书分别实测。

### 外部接口边界

D6 通过后选一个通知渠道试点。业务事件仅带 tenant、业务资源 ID、版本、收件人授权引用及模板 ID。日历只在明确订阅的范围内读取事件 ID、时间和版本，避免采集邀请正文。第三方变更生成待核对差异，员工确认才创建试算。

### 最小投递记录

获准后保存 eventId、tenantId、recipientRef、channel、entityVersion、templateId、status、leaseUntil、attempt、nextAttemptAt、providerReceipt 和脱敏错误分类。以 status、nextAttemptAt 建待领索引。领取与确认都带当前租约令牌并做条件更新，防止旧 worker 覆盖新结果。未配置渠道时不启动 worker，用户仍能从 02 查阅全部业务待办。

### 1 · 投递可靠性

先用本地假接收端，禁止真实消息。

- [x] 首页只读展示本人近期审批结果，退回仍在原待办中。使用独立 SQLite 文件与模拟回执验证回滚、重复、租约过期、重开数据库、限流、撤权及未知结果转核查。
- [ ] D6 确认后接入实际投递。用 tenant、eventId、channel、recipient 复合唯一键。主事务写 pending，短事务领取并设置 leaseUntil，外部投递在事务外。记录 attempt、nextAttemptAt、providerReceipt、脱敏错误分类。限流或暂时错误有界退避，撤权停止，进程重启收回超期租约。对端支持时传稳定幂等键；结果未知且不支持查重时进入人工核查。

**回退** 停 worker 并保留未投递记录，待重新授权后显式恢复。

### 2 · 日历变更到重新规划

依赖 02、06、11 和 D6。新建 apps/web/server/lib/calendar-change.ts，先仅输入合成事件。

- [x] 合成签名事件验证授权、明确关联、去重、乱序、跨时区同一时刻、取消与拒绝。仅生成待核对建议，不创建申请。
- [ ] D6 确认后接入订阅与人工试算。按供应方事件 ID 与版本去重，校验签名、租户归属和授权有效期。以明确关联的 tripId 匹配，缺映射先询问。时间改变后校验原返程是否仍可达，展示冲突原因与“重新试算”，禁止后台替换原申请。撤销订阅后停止读取，按已确认留存规则清理。

**回退** 停用订阅入口，手动录入继续可用。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 投递可靠性**　`pnpm build && node --test apps/web/test/notification-outbox.test.mjs`

回滚零消息，重复业务命令一条待投递；发送后崩溃不重复业务写入，不宣称跨系统恰好一次。

**2 · 日历变更到重新规划**　`pnpm build && pnpm test:e2e employee --workers=1`

同一变更通知重放仅一个待办；取消、乱序、时区变化、用户拒绝均不修改正式行程。
