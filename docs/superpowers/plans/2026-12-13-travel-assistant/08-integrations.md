# 08 · 外部动态与站内提醒 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在有可靠数据的情况下告诉员工下一段出行发生了什么，缺少来源时明确未知。

**Architecture:** 由 Web 持有供应商配置、权限与缓存，前端仅消费标准化只读投影。

**Tech Stack:** Nitro、shared、服务端只读适配器。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

先读 SPEC §1、6、8 和 D4、D6、D7，完成 [07](07-tools.md) 后执行。业务目标已确认，供应商、费用、外发范围和保留期限没有指定。当前代码没有足以承诺实时航班、车站、酒店订单和天气的权威来源。未接入时只展示已有行程、手动核对与安全入口。

## 一、先确定每类功能的依据

| 能力 | 需要的最少数据 | 可见结果 | 禁止推断 |
|---|---|---|---|
| 目的地天气 | 规范城市、目的地本地日、获准天气源 | 温度、天气、更新时间、来源和简短准备建议 | 超出预报范围给具体温度，从员工位置猜目的地 |
| 航班动态 | 航班号、日期、出发地、可识别航段和服务源 | 计划/预计/实际时间分列，延误、取消、航站楼变化 | 只靠城市对匹配多个航班或宣称已改签 |
| 铁路与车站变化 | 车次、日期、出发到达站、可靠动态信息 | 原站与新站、变更时间、核对提示 | 缺官方变化记录时推断站台、检票口 |
| 出发提醒 | 已确认时刻和本人主动选择的本次提前量 | 站内即将出发、查看详情、标记本人已核对 | 未取得路况就承诺一定赶得上，或自动推送企业消息 |
| 酒店、订单、支持电话 | 经授权订单、企业目录或本人明示的个人记录 | 来源、地址、复制、明确点击后交给系统 | 模型补全真实联系方式、代拨或上传通讯录 |

## 二、实施顺序

- [ ] 先用无配置反例确保 `app/components/tools/TripUpdates.vue` 不显示任何虚假动态，也不发供应商请求。新增 `packages/shared/src/trip-updates.ts` 的严格联合类型，时间包含时区，来源区分提供方、原行程、个人记录，禁止未知响应直接进页面。
- [ ] `server/lib/trip-updates.ts` 接收已授权的 tenant、actor 和 trip，按可靠的外部航段键关联。新增 `server/api/trips/[id]/updates.get.ts`，支持 weather / flight / rail，读取前重新校验本人和行程版本。目的地天气只传城市与日期，交通只传查询必需标识。地址、密钥及网络访问由服务端白名单管理，不接受模型传任意 URL。
- [ ] provider 启用前记录可用区域、字段、授权与数据处理条件、调用限额、缓存时限和故障联系人。单位和时区归一化；缺唯一航段不请求。相同范围合并请求，按租户、资源、版本、来源隔离缓存，供应商限流遵守重试指示。无来源时不将示例替换成 Live。数据异常时禁用单通道，不影响聊天、核对和报销。
- [ ] 通过 07 的工具卡、原行程详情和首页展示同一状态。分清原计划与最新动态。对照最新两次有效的同一航段记录，确有变化才标“有更新”。过期保留“上次更新于…”与手动刷新，过期数据不能作新结论。不同来源冲突并列，提供核对原渠道入口。不要修改正式行程和批准额。
- [ ] 站内提示由访问首页、工具或行程详情及回前台时读取，前台如有确定时间可定时更新。按本人、行程、节点、来源版本、提醒类型去重。个人勾选不等于外部订单确认。关闭页面后的系统级提醒、企微/飞书推送、短信、外部订阅和后台队列未开放，不能写成保证送达。
- [ ] 进入生产前检查真实身份、域名、同源、持久卷、HTTPS 代理 SSE、备份恢复、数据保留与容器软键盘。使用 [部署手册](../../../deployment-verification.md) 和 [试点记录](../../../pilot-acceptance.md)。无目标条件时保留开放门槛。生产禁用示例数据、探针和组件预览页。

```ts
type Update<T> =
  | { state: 'ready' | 'stale', source: string, observedAt: string,
      expiresAt: string, data: T }
  | { state: 'unconfigured' | 'ambiguous' | 'unavailable' | 'out_of_range',
      retryable: boolean }
```

## 三、最小验收

同一航段分别返回准点、变更、过期、无唯一匹配。只有第二次有依据时出现变化，旧请求不得覆盖新行程。确认第三方请求不含姓名、凭据日志、会话原文和原票。没有真实供应商时只验隔离适配和未配置行为，记录“未验 Live”。建议提交 `feat(travel): surface source-aware journey updates`。
