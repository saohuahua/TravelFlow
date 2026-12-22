# 09 · 实施检查与交接

[总入口](README.md) · 先读根 AGENTS、TASKS 对应门槛。下列均为实施时的检查，当前文档交付未运行应用回归。

## 分批验证，不扩建测试平台

每片只新增最能防止回归的一条失败样例，其余优先复用现有测试和一次人工通路。数据、权限、幂等、确认与恢复的底线不因“轻测试”降低。使用合成身份、隔离数据库和独立附件目录。需要运行构建服务的检查先 build，旧 .output 不能证明本轮通过。以下命令从根目录执行。

```powershell
git status --short
node --version
pnpm --version
pnpm typecheck
pnpm build
```

预期 Node v24.19.0、pnpm 12.8.1，类型和构建退出码 0。对照入口文件和锁版本，不刷新无关依赖。按下表选本次相关命令。

| 阶段 | 复用命令或检查 | 最小通过条件 |
|---|---|---|
| 01 | `pnpm test:e2e employee.spec.mjs` | 两端直达聊天，旧链接参数保留，个人中心进记录并回到原筛选 |
| 02 | `node --test packages/shared/test/assistant.test.mjs apps/web/test/live-harness.test.mjs`；`pnpm test:e2e trip-approval.spec.mjs` | 闲聊无行程工具，快捷查询可追问，待审批未被替换。缺配置、429 与断流无伪成功 |
| 03 | `node --test packages/shared/test/run-state.test.mjs packages/shared/test/protocol.test.mjs`；`pnpm test:e2e trip-comparison.spec.mjs policy.spec.mjs` | 已观察正文增量早于完成，重连无重复，卡片和来源正确，旧版本不能提交 |
| 03T | `node --test apps/web/test/ai-console.test.mjs`；`pnpm test:e2e ai-console.spec.mjs` | 失败轮可查看成功工具、模型元数据有来源、未授权角色不请求 Trace |
| 04 | `rg -n '<select\b' apps/web/app -g '*.vue'`；`pnpm test:e2e employee.spec.mjs showcase-ui.spec.mjs ai-console.spec.mjs` | 无业务层裸下拉。rg 无命中正常为 1；页面能用键盘和手机完成选择，生产没有样例页 |
| 05 | `pnpm test:e2e receipts.spec.mjs reimbursement.spec.mjs` | 聊天核对与详情一致，失败可重试，补件和再次提交仅一份回执 |
| 06 | 扩展 employee.spec.mjs，`pnpm test:e2e employee.spec.mjs`，打开三种合成导出文件 | 版本冲突不丢新编辑、移除后能恢复、越权不能下载、中文与日期正确 |
| 07 | `pnpm test:e2e employee.spec.mjs`，增加本人记录隔离检查 | 四项底栏、可发现工具、无网保留、个人记录和正式账隔离 |
| 08 | `node --test apps/web/test/build-boundaries.test.mjs`，按接入情况执行受控合成检查 | 无配置不展示动态；外部受限时不影响本地业务，记录来源与未验项 |

### 两条可以直接加入现有用例的示例

```js
// apps/web/test/employee.spec.mjs，复用 freshEmployee 与 signIn
freshEmployee('travel opens chat and personal trips stay accessible', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: '差旅', exact: true }).click()
  await expect(page).toHaveURL(/\/trips$/)
  await expect(page.getByRole('textbox', { name: '差旅消息' })).toBeVisible()
  await page.getByRole('link', { name: '我的', exact: true }).click()
  await page.getByRole('tab', { name: '我的差旅' }).click()
  await expect(page).toHaveURL(/tab=trips/)
  await expect(page.getByText('华南客户交付', { exact: true }).first()).toBeVisible()
})
```

```js
// packages/shared/test/run-state.test.mjs，复用已有 state、delta、reduceRun
test('completed text replaces partial text without creating a second part', () => {
  const a = reduceRun(state, delta)
  const b = reduceRun(a, { ...delta, seq: 2, payload: { messageId: 'assistant', delta: '第二段' } })
  const c = reduceRun(b, { ...delta, seq: 3, type: 'message.completed',
    payload: { messageId: 'assistant', text: '第一段第二段' } })
  assert.equal(c.messages.length, 1)
  assert.equal(c.messages[0].text, '第一段第二段')
  assert.equal(c.parts.filter(p => p.id === 'assistant').length, 1)
})
```

第二条固定已有 reducer 语义。真正的流式失败反例在 03 的提供方门闩处，避免仅凭打字动画认定后端已经流式。既有测试中 /agent、/trips 列表、selectOption、临时咨询不落历史的断言需按真实场景迁移，不能全删。

## 实施后的五分钟产品走查

1. 打开 /agent?session，最终 /trips 只有新对话和三个直查入口，输入“hi”，接着“写个会议延期通知”“短点，英文”。无强制日期、行程或假工具步骤。输入“推荐个游戏”，能自然收住话题。
2. 在同一会话询问实际行程，选一趟后追问“那多住两晚呢”“为什么 B 便宜”。核对金额来源、日期和证据。系统不能从演示日期推断今日。进入确认预览，转问进度后仍能返回。用另一窗口更新版本，旧卡要求重新读取。
3. 点“查进度”，看到本人待办优先，已有输入没有丢。选一张合成票，核对错误金额、同票重复、补件、回执。只在隔离环境模拟批准，不对开发业务单操作。
4. 新会话从零规划，保存草稿，调整跨日安排，预览下载，再去工具中心完成下一站、个人核对与缺票定位。手机 390×844、桌面 1440×900 为主，补 320px 和 768px 溢出、中文输入法、减少动效、Esc 还焦。
5. 用授权管理员打开 [03T](03-trace.md) 两个目标视图。比对合成记录和真实 Live 的字段来源；检查树、火焰图、JSON、回放和失败跳转。人工确认生成质量与技术指标分别记录。

## 上线与失败恢复

- 先部署兼容读端与可回滚的增量表，再开放写入与新事件生产。升级前备份 SQLite 及附件目录。遇问题按入口关闭新产生行为，保留原记录、只读访问和旧链接，不删除迁移表、不回滚已确认业务、不把模型切换成假成功。
- 集成后在锁定环境执行 `pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm test:e2e`。仅涉及评测口径、样本或发布指标时追加 `pnpm eval`，不为纯控件调整启动付费对照。走查定性结果不得当成生产准确率。未配置供应商、真机或生产代理须如实标未验。
- 回填 SPEC 的助手范围、API、分支、输出和观测；DESIGN 的路由、组件、员工分析和管理员四栏；TASKS 的实际结果；AGENTS 只在跨模块工作约定确实变化时更新。旧 D1 仅对已确认范围收口，D2–D8 未确认的权限、口径、外发和留存维持原边界。
- 每批交接写出可操作路径、预期反馈、关键改动文件、实际依赖与模式、命令和结果、风险、恢复方法、下一个未通过门槛。只勾选有可复核证据的事项。
