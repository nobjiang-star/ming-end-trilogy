# 当前状态

更新时间：2026-11-23 00:46（Asia/Shanghai，UTC+8）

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

## 仍待完成

- 不开始引擎或游戏功能实现。产品范围中仍未锁定的事项见 [docs/项目边界与待定项.md](./docs/项目边界与待定项.md)。
- 本轮不再出图、不开始实现。是否启用首张切片的火器占位，以及概念图的进一步修正，均不在本轮实现范围内。其他应用若接手，须由用户自行授予私有仓库访问权并登录各自工具；不要把未落地的邮件中转写成已启用流程。
