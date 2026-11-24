---
name: gemini-web-offload
description: >-
  Use this skill when offloading heavy creative generation or deep-research tasks
  (such as 1619 Ming-era concept art, battlefield soundtrack beds via Gemini audio
  tools, multi-source Deep Research reports, or long-form design drafts) to the user's
  logged-in Gemini web app via the browser subagent, and collecting deliverables back
  into this repository via browser direct download, Google Docs/Drive export, or Gmail
  retrieval.
---

# Gemini 网页算力分流与产物回收（`gemini-web-offload`）

将耗时长、高算力消耗或依赖网页端专属多媒体/深研能力的任务，通过 `browser` 子代理分流给用户在浏览器中登录的 [Gemini 网页端](https://gemini.google.com/)，再将生成物与原始提示词规范回收到本仓库。

---

## 1. 分流边界：何时交 Gemini，何时留本地

| 适合交给 Gemini 网页端 | 留在本机 Antigravity / 工程流水线 |
| --- | --- |
| 概念原图探索（兵种/地形/UI 风格参考板） | 源码编辑、TypeScript/Vite 构建、无头回归与实机测试 |
| 战场配乐、氛围音床（30s+ 背景轨） | **0.2–0.8s 颗粒化单发战斗 SFX**（用 CC0 拟音采样或 Web Audio 合成） |
| 跨多文献/史料的 Deep Research 长篇研报 | 史实最终定稿、红线审校与仓库治理（ADR / STATUS） |
| 复杂文案初稿、多方案发散对比 | 正式 3D 网格/骨骼/贴图生产资产定型 |

> 详情与视觉史顾约束先对照：[docs/workflows/Gemini网页素材流程.md](../../../docs/workflows/Gemini%E7%BD%91%E9%A1%B5%E7%B4%A0%E6%9D%90%E6%B5%81%E7%A8%8B.md) 与 [docs/团队规范.md](../../../docs/%E5%9B%A2%E9%98%9F%E8%A7%84%E8%8C%83.md)。

---

## 2. 安全、额度与事实红线（不可违背）

1. **登录与反爬边界**：必须由**用户自己**在浏览器中登录 Gemini；遇到登录页、2FA 或 CAPTCHA/人机验证时**立刻停止并请用户在浏览器面板亲自完成**，随后用同一 `conversationId` 唤醒 `browser` 子代理续跑。严禁记录、保存或尝试窃取/绕过 Cookie、令牌、口令或人机校验。
2. **绝不承诺额度**：不得宣称“交给网页端 Gemini 就一定不消耗当前应用额度”；是否消耗以当场平台行为为准。
3. **当场核验设定**：不得预设模型名或默认可用功能。每次投放前在页面中读取当前可见的模型与思考档位/工具名称（如历史上曾实测 `4 Neon` + 思考 `高`，具体以当场界面为准），且**严禁把对话模型名写成图像或音频后端名称**。
4. **个人隐私与仓库卫生**：含个人头像、邮箱地址或账号设置菜单的页面截图一律不得提交 Git（`**/gemini_*_screenshot.png` 已在 `.gitignore` 中忽略）。
5. **1619 史料与边界声明**：投放明末/萨尔浒主题提示词前须锁定红线——辽东边军为「车营、步营、骑营」（非京师三大营）、后金为「八旗/巴牙喇」（严禁 1631 年始建的「乌真超哈」「关宁铁骑」、红夷大炮、清中后期长辫与马铠，东路主将为「刘綎」非「刘绖」）；雪地与半封冻冰河须标注为【审美复原变体 · 玩法改编】。

---

## 3. 标准 6 步工作流

1. **拟定任务单与约束清单**
   - 写清目标类型（图像 / 配乐氛围 / Deep Research / 长文）、数量（如 2 首配乐或 1 批概念图）、格式要求，以及明确不可出现的时代错置元素。
2. **启动 `browser` 子代理打开 Gemini**
   - 调用 `invoke_subagent`（`TypeName: "browser"`，`Model: "flash"`），提示其访问 `https://gemini.google.com/`。
   - **首次检查登录状态**：若跳转到登录页，子代理须立即回报 `PAUSED_FOR_LOGIN` 并停在该页面；主代理向用户说明后等待其登录，再用 `send_message` 唤醒同一 `conversationId` 继续。
3. **核验界面选项并投放提示词**
   - 子代理在页面内查看并回传当前选中的模型名称、思考档位及创作工具入口（如图像生成工具、音乐/音频创作工具、Deep Research）。
   - 如任务需要深思/多图/音频，在页面先切到可用较高档位后再逐字输入提示词并发送。
4. **等待生成与现场质量初筛**
   - 等待完整响应渲染结束（长任务或 Deep Research 可在子代理侧分段等待）。
   - 图像/长文先检查是否出现明显的明清穿帮、人数超标、截断或工具拒答；必要时在**同一对话**补发至多 1 轮精确修正指令，避免盲目连开多轮浪费配额。
5. **通过三通道之一回收落地**
   - 详见 [delivery-channels.md](./references/delivery-channels.md)：
     - **通道 A（默认首选）**：浏览器内直接点击下载原图/MP3/WAV，核验文件完整后迁入仓库对应目录；
     - **通道 B（长文/深研首选）**：使用 Gemini 的「导出至 Google 文档（Export to Docs）」，再由本机已连接的 `gdrive` CLI 导出为 Markdown/PDF 落盘；
     - **通道 C（异步/草稿回收）**：仅在用户明确开启 Gmail 权限且确认发送/保存时使用，支持读取「在 Gmail 中起草」或约定主题 `[AGY-GEMINI] <任务名> <日期>` 邮件（**严禁未经用户手动确认自动发送任何对外邮件**）。
6. **登记来源、校验文件并汇报**
   - 依据 [provenance-template.md](./references/provenance-template.md) 在目标目录生成或追加来源与逐字提示词记录；
   - 执行文件存在性、非空字节数及格式校验（例如图/音频可正常识别、Markdown 无乱码、无凭据泄露）；
   - 若涉及概念图批次回收入库，同步更新 `assets/concept/README.md`；若涉及 Demo 音乐/素材包入库，登记授权说明（如 `prototype/sarhu-camp-3d/public/THIRD_PARTY.md`）；最后给用户简洁结果摘要与已知局限。
