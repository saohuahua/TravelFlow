# shadcn-vue · 72 项组件逐项去向

[返回 04](04-interface.md) · [官方组件目录](https://www.shadcn-vue.com/docs/components)

按用户截图顺序核对。默认采用对应官网源码或组合方式。标“暂缓”或“不采用”的条目不安装。官网示例里的模拟数据、业务动作和主题变量替换成项目实现。

| 序号 | 官方组件 | 使用位置或取舍 | 统一规则 |
|---|---|---|---|
| 1 | Accordion | 制度章节和常见问题 | 按标题聚焦展开 |
| 2 | Alert | 断线、冲突、权限、保存失败 | 持续到问题解除 |
| 3 | Alert Dialog | 提交、替换申请、移入回收站 | 明确后果，默认聚焦保留操作 |
| 4 | Aspect Ratio | 票据缩略图 | 原图等比，允许放大 |
| 5 | Attachment | 聊天附件与票夹 | 状态、重试与移除 |
| 6 | Avatar | 本人身份 | 缺图显示姓名首字 |
| 7 | Badge | 状态、模式、草案 | 图文双编码 |
| 8 | Breadcrumb | 桌面详情层级 | 返回保留筛选 |
| 9 | Bubble | 用户消息 | 助手正文不加气泡 |
| 10 | Button | 全站操作 | 复用 UiButton，区分 submit 与普通按钮 |
| 11 | Button Group | 导出、上一项下一项 | 窄屏收进更多 |
| 12 | Calendar | 会议日期、服务日 | 禁用非法日期并解释 |
| 13 | Card | 业务容器 | 沿用 UiCard 和单一主操作 |
| 14 | Carousel | 多票预览 | 支持滑动、键盘、页码，禁止自动播放 |
| 15 | Chart | 统计图图例与提示 | 保留 Viz 专业图形 |
| 16 | Checkbox | 清单与批选 | 部分选中有中间态 |
| 17 | Code Block | 管理员安全 JSON | 仅复制已脱敏内容 |
| 18 | Collapsible | 分析过程、费用明细 | 保持阅读锚点 |
| 19 | Combobox | 多行程、候选、长列表 | 输入法、清空和无匹配 |
| 20 | Command | 统一搜索 | Ctrl/⌘ K 和可见按钮 |
| 21 | Context Menu | 会话右键 | 提供相同的更多按钮 |
| 22 | Data Table | 行程、财务、制度、轨迹 | 排序分页，明确批选范围 |
| 23 | Date Picker | 日期字段 | 手输与弹窗共享校验 |
| 24 | Dialog | 桌面改名、短表单 | 关闭恢复焦点 |
| 25 | Drawer | 手机选单、核对与确认 | 安全区和固定底部操作 |
| 26 | Dropdown Menu | 更多操作、历史管理 | 动作菜单不能用于取值 |
| 27 | Empty | 无行程、无草稿、无匹配 | 给相关下一步 |
| 28 | Field | 控件和错误排版 | 首错可聚焦 |
| 29 | Form | 表单级校验组合 | 沿用 shared 契约 |
| 30 | Hover Card | 桌面术语与引用速览 | 同内容可点开 |
| 31 | Input | 标题、搜索字段 | 复用错误与只读态 |
| 32 | Input Group | 聊天输入、单位、清空 | 按钮有名称 |
| 33 | Input OTP | 暂缓，无验证码登录 | 不扩大认证范围 |
| 34 | Item | 移动列表、待办、文件行 | 按钮不嵌入链接 |
| 35 | Kbd | 快捷键提示 | 按系统显示 |
| 36 | Label | 所有表单 | 显式关联控件 ID |
| 37 | Marker | 命中片段与原文定位 | 仅按受控范围高亮 |
| 38 | Menubar | 暂缓，暂无多级桌面菜单 | 沿用命令菜单 |
| 39 | Message | 对话角色与正文 | 文本与卡片分开 |
| 40 | Message Scroller | 聊天滚动和回到底部 | 只留一个滚动控制器 |
| 41 | Native Select | 明确不采用 | 不满足替换原生下拉的要求 |
| 42 | Navigation Menu | 一级导航与底栏 | 路由选中态一致 |
| 43 | Number Field | 金额、晚数、天数 | 金额解析为整数分，允许清空 |
| 44 | Pagination | 长表格 | 保留筛选，移动可加载更多 |
| 45 | Pin Input | 暂缓，无 PIN 场景 | 不新增身份流程 |
| 46 | Popover | 日历、短筛选 | 自动避让视口 |
| 47 | Progress | 上传与业务阶段 | 无百分比时不编数字 |
| 48 | Questionnaire | 规划缺项和多步追问 | 可打字、回退和跳过非必填 |
| 49 | Radio Group | 方案和口径 | 选择不提交 |
| 50 | Range Calendar | 入住退房、草案区间 | 退房日不计住宿 |
| 51 | Resizable | 财务三栏与轨迹四栏 | 键盘调宽，可恢复默认 |
| 52 | Scroll Area | 历史、长列表、侧栏 | 保留手势 |
| 53 | Select | 固定枚举、筛选 | 支持 0 和空值，长列表改 Combobox |
| 54 | Separator | 分组和栏间分隔 | 1px 语义边线 |
| 55 | Sheet | 桌面上下文、来源和长表单 | 独立滚动 |
| 56 | Sidebar | 桌面导航与可收历史 | 避免双重导航占宽 |
| 57 | Skeleton | 页面与卡片首载 | 尺寸贴近最终内容 |
| 58 | Slider | 试算目标粗调 | 有精确输入，不改批准额 |
| 59 | Sonner | 复制、收藏、保存反馈 | 不承载关键失败 |
| 60 | Spinner | 按钮级等待 | 防重复点击 |
| 61 | Stepper | 报销六态和多步核对 | 明确当前步骤、退回路径 |
| 62 | Switch | 紧凑模式与显示偏好 | 失败恢复原值 |
| 63 | Table | 差标矩阵和简单明细 | 表头关联和数字对齐 |
| 64 | Tabs | 我的、正式/草稿、节点详情 | 地址可恢复 |
| 65 | Tags Input | 草稿自定义标签、筛选 | 输入法完成后才添加 |
| 66 | Textarea | 退回理由、对话 | 可伸缩，说明长度 |
| 67 | Toast | 不采用第二套通知 | 轻反馈统一 Sonner |
| 68 | Toggle | 收藏、置顶 | aria-pressed 与状态文案 |
| 69 | Toggle Group | 账本/卡片、调用树/火焰图 | 单选不可清空 |
| 70 | Tooltip | 图标说明、截断全名 | 聚焦可达，不替代标签 |
| 71 | Trace | 分析步骤与调用树 | 只显示获准的摘要 |
| 72 | Typography | 标题、正文、表格、说明 | 沿用语义 Token |

重点核对 [Select](https://www.shadcn-vue.com/docs/components/select)、[Combobox](https://www.shadcn-vue.com/docs/components/combobox)、[Questionnaire](https://www.shadcn-vue.com/docs/components/questionnaire)、[Attachment](https://www.shadcn-vue.com/docs/components/attachment)、[Trace](https://www.shadcn-vue.com/docs/components/trace)。功能组合和组件原语分开登记，避免把模式名当作可安装的独立 npm 包。
