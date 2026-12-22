# 04 · 全站组件和交互规范 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 同一类操作在聊天、首页、行程、财务、制度与 AI 控制台拥有一致行为。

**Architecture:** 按官方源码组合组件，保留既有设计变量和领域组件。开发环境先验样例，再逐页接入。

**Tech Stack:** shadcn-vue、Reka UI、Tailwind、Nuxt 4。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

先读 DESIGN §1–6、[72 项对照](04-catalog.md) 与 [03](03-stream.md)。优先落地 03 所需的聊天原语，再推广。不要为展示一个组件额外增加一个业务入口。

## A. 源码与样例页

- [ ] 先以首页“选择行程”验证原生下拉现状。按 [官方 Nuxt 方案](https://www.shadcn-vue.com/docs/installation/nuxt) 核对 `apps/web/components.json`、`nuxt.config.ts`、`app/assets/main.css` 与 `app/lib/ui.ts`。保留现有 cn 和 Tailwind Vite 集成，别重复初始化、覆盖 UiButton、UiCard 或重置全站 CSS。生成工具仅用于取源码。记录来源 URL、取用日期和新增依赖锁版本，逐批检查 package.json 与 pnpm-lock.yaml 差异。
- [ ] 下层原语存 `app/components/ui/<官方目录>/`，使用显式命名导入避免 Nuxt 自动导入冲突。既有 `ui/Button.vue`、`Card.vue`、`AdaptivePanel.vue` 保持上层接口，按需接内部组件。图标统一 lucide-vue-next，官方示例中不同图标包按同名映射。需要 VueUse、日期、表格或动画依赖时核对实际 import 并以 web 直接依赖锁定，禁止依赖偶然提升。组件缺失先查官方是否为多个原语组合。
- [ ] 新增 `apps/web/dev/UiGallery.vue`，在 nuxt.config.ts 仅开发模式通过 pages:extend 注册 `/__dev/ui`。使用隔离合成 props，不调用模型、员工、财务或控制台 API。不把开发开关交给 query，生产构建检查路由与素材均不存在。预览式样不能伪装为实际 Live 数据。
- [ ] 页签「基础、选择和表单、导航和列表、弹层反馈、聊天、票据、轨迹」。顶部切 320/390/768/1024/1440、标准/紧凑、正常/减少动效、键盘焦点。用真实视口或隔离 iframe 触发媒体查询。每个样例列默认、悬停、选中、聚焦、禁用、加载、空、失败、只读和超长状态中适用者。聊天可逐帧推进 delta、卡片更新、断线、恢复、过期；轨迹可选 03T 两个参考场景。显示对应源码路径与组件名。
- [ ] 在 `app/components/ui/` 增加 TravelChoice.vue、TravelDate.vue、MoneyField.vue、StatusNotice.vue 等跨页面确有复用的组合。基础按钮只负责外观和原生行为，不包装授权。先完成两个真实消费者再提取公共逻辑。

## B. 35 处下拉逐项迁移顺序

| 文件，相对 app/ | 数量 | 替换和容易漏掉的逻辑 |
|---|---:|---|
| components/agent/Branches.vue | 2 | 检查点和对比版本用 Combobox，区分同名时间和当前分支 |
| components/trip/Decision.vue | 1 | 优先条件用 Radio Group，保留值键 |
| components/trip/Propose.vue | 1 | A/B 选择和上方卡片共用 selectedCalculationId，取消双重选择 |
| components/trip/Steering.vue | 2 | 调整类型 Select，方案 Radio Group；切类型清理无效字段 |
| components/policy/Stay.vue | 2 | 城市级别 Select，金额口径 Toggle Group，区分每晚与总额 |
| pages/home.vue | 2 | 行程用 Combobox，城市级别 Select，选中只触发一次 runQuickCheck |
| components/trip/ReceiptPrecheck.vue | 4 | 票据和费用关联 Combobox，类型和子类 Select，保留只读锁和未关联 |
| pages/finance/index.vue | 1 | 风险或状态筛选 Select，切换复位页码 |
| pages/policies.vue | 4 | 类别、城市、子类、职级 Select，父项变更检查子项 |
| components/ai/Trace.vue | 3 | 类型、模式、状态 Select，保留“全部”和深链 |
| components/ai/Replay.vue | 1 | 同类对照 Combobox，排除不可比运行 |
| components/ai/Eval.vue | 5 | 实验、数据划分、模式、对照、执行口径，长对照用 Combobox |
| components/ai/Sandbox.vue | 7 | 数据集、城市、级别、草案、样本职级、服务日、价格区间。切数据集清草案和失效项，保留结构化数值 |

```ts
type ChoiceValue = string | number
type ChoiceOption<T extends ChoiceValue> = {
  value: T, label: string, description?: string, disabled?: boolean
}
export function choiceKey(v: ChoiceValue) {
  return typeof v === 'number' ? 'n-' + v : 's-' + v
}
export function choiceValue<T extends ChoiceValue>(rows: ChoiceOption<T>[], key: string) {
  return rows.find(r => choiceKey(r.value) === key && !r.disabled)?.value
}
```

- [ ] TravelChoice 使用带类型的 v-model、options、label、placeholder、disabled、loading、error、searchable。内部 key 映射回原值，空字符串“全部”、0、数字 1、字符串“1”、undefined 各有不同含义。禁用项忽略，取消选择恢复原值，不再读取 event.target。选项刷新后旧值失效就提示重选，不默认提交第一项。
- [ ] 桌面短列表 Select、长名单或需要搜索时 Combobox、2–4 个并列项可 Radio Group 或 Toggle Group。手机 Drawer 内显示标题、返回、可搜索列表，单选即时应用并关闭，多选有重置/应用。已有抽屉内用内页替换，返回保留滚动和编辑值，避免重复遮罩与锁焦。
- [ ] 日期 Date Picker + Calendar/Range Calendar。输入和点选共用校验，支持键盘改值、今天、清空和日期范围。业务日以本地日字符串传递，不经 UTC 转换漂移。金额按分解析，精度超两位就地提示，保留正在输入的小数点；0、空、负差额分别表示。Checkbox、Switch、Tags Input、Textarea 均有可见标签和描述关联。
- [ ] 全站审计裸 button、input、textarea、details、table、dialog 和手写 tab。已有组件内部原生语义、文件选择器、链接、表格语义、屏幕阅读辅助保留。外露文本输入、对话框、菜单、切换组、分页、反馈及筛选均用对照表指定组合。替换 ReceiptSource 的 dialog 时同步移除 ReceiptPrecheck 中依赖 dialog[open] 的布局选择器，桌面并排、手机底部。
- [ ] 更新 `test/{ai-console,reimbursement,showcase-ui,trip-approval,trip-comparison}.spec.mjs` 里使用 selectOption 的地方，改为按角色点击触发器和选项。检查原有 CSS 中绑定 textarea:focus 的选择器，键盘弹出后仍可输入和发送。

## C. 全局界面规则

| 项 | 统一值与交互 |
|---|---|
| 颜色 | 白 #FFF、正文 #222、次要 #595959、分隔 #E5E5E5、浅区 #F7F7F7、主色/焦点 #C52248、点缀 #FF385C。成功 #08785D、待办 #875100、风险 #B42318。复用 main.css，不在页面复制十六进制 |
| 尺寸 | 4px 网格，常用间距 8/12/16/24，卡圆角 14，正文 14–16，输入 16，标题 16–20，页标题 28，数字等宽。移动热区至少 44px，桌面紧凑可 32–36px，聚焦和选中沿用 1px 边框并改变颜色，无边框控件用 1px 内描边保留键盘焦点 |
| 响应式 | 320–767 底栏与 Drawer，768–1023 折叠导航与 Sheet，1024 起 224px 侧栏，1440 聊天中栏建议 680–848px。财务三栏可调，列宽不足保留单据与结论，用抽屉看依据。用 min-width:0 和长词换行限制横向溢出 |
| 表单 | 聚焦时显示单位与约束，离焦或提交后标错。保留值，首错定位，修改后更新。未保存退出给继续编辑/放弃。提交禁双击，失败可恢复。开关只有无重大副作用时可乐观更新 |
| 反馈 | 复制/保存用 Sonner 约 2.5 秒。错误与撤回风险用持续 Alert。关键提交固定显示状态及回执。加载超过约 200ms 才展示骨架，保留之前数据并注明正在更新。长操作有阶段与停止条件 |
| 弹层 | 桌面短任务 Dialog、长详情 Sheet，手机 Drawer。不可逆或正式提交用明确后果的 Alert Dialog 语义。Escape/返回先关顶层，关闭恢复触发器焦点。主按钮固定，内容可滚，键盘安全区和底栏只预留一次 |
| 动效 | 按钮颜色 120ms，菜单淡入上移 4px / 140ms，消息与卡首次出现 160ms，抽屉 220ms、退出 160ms。进入 ease-out，退出 ease-in。hover 不缩放整卡，卡更新只短暂强调变化项，不逐字反复播放 |
| 可访问性 | 支持 Tab、方向键、Enter、Escape、中文 IME；菜单关闭还焦，状态非纯色提示，图标有可读名称。减少动态时关闭平滑滚动、位移、逐字和持续闪烁。保证放大与窄屏可读 |

```css
:root { --motion-fast: 120ms; --motion-enter: 160ms; --motion-panel: 220ms; }
@media (prefers-reduced-motion: reduce) {
  :root { --motion-fast: 0ms; --motion-enter: 0ms; --motion-panel: 0ms; }
  html:focus-within { scroll-behavior: auto; }
}
```

## D. 页面收口

- [ ] `app/layouts/default.vue`、`app/components/ui/CommandPalette.vue` 统一 Sidebar、Breadcrumb、Command、Kbd 和标签。演示加载、工程术语从员工常规操作移出，模拟业务数据仍明确。财务和管理员入口继续按原身份重认证。无权 Tab 不请求数据。
- [ ] `app/pages/finance/index.vue`、`finance/cases/[caseId].vue` 和 `components/finance/`：队列保留筛选和选中行。凭证、稽核结论、依据可调分栏；退回理由、所缺材料和两次差异在同一核对视角。批准与退回分开，结果持久显示。
- [ ] `app/pages/policies.vue` 和 `components/policy/`：矩阵冻结关键列，版本比较明确旧/新，筛选可重置，原文开 Sheet/Drawer 后回到对应网格。知识文档上传和原件下载保留原权限。
- [ ] `app/pages/ai.vue`、`components/ai/`：表单和列表统一，保留 Eval 来源、沙盒的模拟标识、图例和数据可比性。轨迹按 [03T](03-trace.md)。`app/pages/auth.vue` 登录与加载、无权、重试使用同一套组件。
- [ ] 完成后 `rg -n '<select\b' apps/web/app -g '*.vue'` 应无业务模板命中。表内 13 行各核对一次提交载荷，优先核对 0、空值、数字和只读状态。生产模式 /__dev/ui 不存在。提交建议 `feat(ui): standardize shadcn-vue controls across workspaces`。
