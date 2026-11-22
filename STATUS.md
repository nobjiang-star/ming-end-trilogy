# 当前状态

更新时间：2026-11-23 01:34（Asia/Shanghai，UTC+8）

## 已核实

- GitHub 个人账户 `nobjiang-star` 下的私有仓库：https://github.com/nobjiang-star/ming-end-trilogy 。创建时为空库（无 README / gitignore / license），不是组织库，也不是公开库。
- 本机 `gh` 已登录账户 `nobjiang-star`（`gh auth status` 与 `gh api user` 均确认；未在文档中记录任何凭据）。Git 操作协议为 HTTPS。
- 首次提交 `df20b1184dea4571478fc7d58a06f1203585e4e4`（说明：新增团队基础设施文档与协作规范）已于 2026-11-22 22:54 推送到 `origin/main`。状态说明在后续新提交中更新，不以 amend 改写已推送的历史。
- 官方 Antigravity CLI 已安装：`/home/box/.local/bin/agy`，`agy --version` 为 `1.5.14`。
- 2026-11-22 22:34 已验证登录可用：`agy models` 成功列出模型，不再出现 `Please sign in`。
- 同日 22:34 在 `/tmp/agy-min-probe` 完成最小只读 headless 探测：`agy -p` 要求只回复 `pong`、不使用工具；`--output-format json` 返回 `status=SUCCESS`，`response` 为 `pong`，`duration_seconds` 约 6.09。这只证明登录后的最小调用可用，**不是**性能基准。
- 首次交互外观中，颜色方案已按默认选择 `terminal`。用户选择允许收集 Interactions 数据。2026-11-22 22:58，用户亲自确认工作区信任后，Antigravity CLI 1.5.14 已进入正常输入就绪界面；当时工作目录为临时登录目录 `/tmp/agy-login-session`，未见条款或信任弹窗。该项信任仅针对该临时目录，**不推定**项目目录 `/workspace/ming-end-trilogy` 已被信任。
- 2026-11-22 已把史顾《萨尔浒首作：首轮历史策划 v1》、设计文档与浏览器 Gemini 第一轮概念原图 A/B/C（含实际提示词与来源记录）纳入本仓库。首作不再记为「未定」。三图均为第一轮概念，不是可生产 3D 资产；页面截图、论文 PDF 与大段网页录文未入库。详见 ADR-009。
- 同日稍后已入库人物概念审校 v1（`docs/history/sarhu-character-art-review-v1.md`）。A/B 人物**已初审但非历史定装，已初审不等于通过**。裁片未入库，裁框见该稿入库说明。详见 ADR-010。
- 同日再后，按用户要求将浏览器 Gemini 模型与思考调高后生成了 A 修正尝试 v2，已另目录入库（`assets/concept/gemini-A-units-v2/`），**不覆盖 v1**。实际设置为「更深入的分析 4 Neon」+ 思考「高 / 超级详尽」，生成时可见「Neon 高」；Carbon 当时未解锁。页面未单显图像后端，不得把 4 Neon 说成图像后端。看图未达审校 P0：左栏宽刃长杆、右栏额外长杆仍在，火绳药池仍不明确，变化有限；中下左去盾有体现，但不能称全面修好。B、C 未改。详见 ADR-011。
- 2026-11-23 已入库扩展概念包 8 张（`assets/concept/expanded-pack/`）及史顾扩展约束 v1。八张均为已交付概念，**分别待审，未达生产条件**，不是历史定装或可建模生产资产。骑兵与炮兵只扩大概念范围，不扩大已确认的三个步兵可玩原型。已知缺陷见该目录 review.md。后置槽位与真实网格/贴图/动画/音效仍缺。详见 ADR-012。
- 同日稍后已入库跨应用可移植交接包：根目录 [START_HERE.md](./START_HERE.md)、[AGENTS.md](./AGENTS.md)，以及 `docs/handoff/`、`docs/agents/`、`docs/workflows/`。仅导出四个用户角色的 `name` / `title` / `description` 与可移植操作规范；不含平台内部机制、凭据或会话。原始角色快照若与现行决策冲突，以决策记录与可移植 brief 为准。详见 ADR-013。
- 2026-11-23 01:06–01:34 已采纳「风格化写实」美术方向并允许经史审后由人类画师定稿（[docs/design/美术圣经-v0.md](./docs/design/美术圣经-v0.md)），并启动第 3 轮补图批次（`assets/concept/round3-pack/`，共规划 16 项）：浏览器 Gemini 已生成前 7 张（`TF01`、`KA01`、`M01`–`M03`、`T01`、`T02`）后额度耗尽，原图待从对应对话链接补下载；用户授权改由 Antigravity 内置 `image-generator` 补齐剩余 9 项，其中 7 张（`T03`、`UI01`、`A02`、`A04`、`E02`、`E04`、`E06`）原图、提示词、来源记录、人工总览 `contact-sheet.png` 及看图审校 `review.md` 已入库（分别待审、未达生产条件）；余下 2 张（`H01`、`A05`）因 `gemini-3.1-flash-image` 触达配额上限待重置（预计 2026-11-23 04:52 UTC+8）后补出。详见 ADR-014、ADR-015。

## 仍待完成

- 不开始引擎或游戏功能实现。产品范围中仍未锁定的事项见 [docs/项目边界与待定项.md](./docs/项目边界与待定项.md)。
- 补齐 `round3-pack` 尚未落地的 9 张原图：从浏览器 Gemini 已有 7 个对话链接补下载 `TF01`、`KA01`、`M01`–`M03`、`T01`、`T02`（不耗额度）并看图审校；待配额重置后补出 `H01`、`A05`。所有概念图均待明史顾问复核后方可用于定稿。是否启用首张切片的火器占位仍未拍板。
