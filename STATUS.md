# 当前状态

更新时间：2026-11-23 11:50（Asia/Shanghai，UTC+8）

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
- 2026-11-23 01:06–01:53 已采纳「风格化写实」美术方向并允许经史审后由人类画师定稿（[docs/design/美术圣经-v0.md](./docs/design/美术圣经-v0.md)），并完成第 3 轮补图批次（`assets/concept/round3-pack/`，**16/16 原图全部落盘入库，分别待审、未达生产条件**）：其中 7 张由 Antigravity 内置 `image-generator` 生成（`T03`、`UI01`、`A02`、`A04`、`E02`、`E04`、`E06`），9 张经用户授权调用本机 ChatGPT 图像脚本补齐（`TF01`、`KA01`、`M01`–`M03`、`T01`、`T02`、`H01`、`A05`；脚本与凭据留在本机不入库），并已入库全 16 张 4×4 人工总览 `contact-sheet.png` 与逐张看图审校 `review.md`。详见 ADR-014、ADR-015、ADR-016。

- 2026-11-23 02:41–03:12 经用户拍板授权开工首张切片「萨尔浒山留营受攻」3D 可玩交战 Demo（ADR-017），由 4 位专职 Agent 并行完成明史审校文案、高分段 PBR 雕塑建模与 160×160 辽东山营地形、零耦合 RTS 编队/士气/撤离模拟引擎、Web Audio 空间战场音效与原创明代刻本/舆图 HUD，总装于 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/)。已通过 `tsc --noEmit && vite build`、120s 无头仿真及 1440×900 浏览器两轮实机截图验收（控制台报错 0，已修复首轮火绳枪斜挎带外飘与窄屏 HUD 重叠）。已内置 `.glb` 热替换插槽（`public/models/`）。**正式 Steam 引擎、硬件档位、预算、正式游戏名与约 500 人口径仍保持未定**。

- 2026-11-23 08:25–09:53 按用户正式拍板（ADR-018），已锁定 **Unity 6（`6000.6.10f1`）+ URP 3D** 为 Steam Desktop 正式开发引擎，本机已安装官方 Unity CLI 1.0.1 与 Unity Editor `6000.6.10f1` 并激活免费 Unity Personal 许可；正式工程位于 [unity/SarhuCamp/](./unity/SarhuCamp/)（含正式场景 `Assets/_Project/Scenes/SarhuCampBattle.unity`、URP 视觉基线与 M1 垂直切片，编译 `0 errors / 0 warnings`，已完成 macOS 构建验证）。
- 2026-11-23 10:35–11:50 依用户试玩反馈通过并完成 **ADR-020（M2-Grand）**：
  1. 已补齐第 4 轮雪寒山河与骑步兵种概念探索图包（`assets/concept/round4-pack/`，**6/6 原图全部落盘入库，含 `contact-sheet.png` 与 `review.md`，分别待审、未达生产条件**）；
  2. 已将 Unity 6 正式工程（`unity/SarhuCamp/`）全面升级为 **`360×360` 辽东崇山峻岭、雪地与半封冻冰河双渡口大战场**（明确标注【审美复原变体/玩法改编】，不声称三月初一实测全雪或整军踏冰，无现代水库岸线）；
  3. 已实装 **7 类骑步兵种共 19 支编队（332 人/骑，含 68 匹铰接四足无铠战马）**：明军可指挥 9 队 168 人/骑（3 长枪 + 2 刀牌 + 2 火绳鸟铳 + 2 无马铠辽东游骑，严禁贴「关宁铁骑」）vs 后金三波次 AI 10 队 164 人/骑（4 弓步 + 3 重甲长柄战刀先锋 + 3 无马铠游骑，毛缘盔遮发、弓刀互斥）；
  4. 已实装右键按住拖拽拉阵型线（`IssueMoveLine`）、世界空间编队旗标、20 路 3D 空间战场/马蹄/冲锋音效、9 队紧凑刻本 HUD 与雪山冰河双渡口动态舆图小地图；
  5. 已通过 Unity `6000.6.10f1` 编译（`0 errors / 0 warnings`）、120s 无头仿真（`2.161 ms/step`）、Play Mode 1440×900 实拍六轴视觉验收（Fix Pass 后全部 ≥ 4.5/5，6,565 个 Renderer `DefaultMats=0`、`BrokenOrNonURP=0`，Editor Play Mode 332 单位同屏实测 `~21.8 FPS`）及 macOS 独立桌面构建（`Build/SarhuCamp.app` 80.0 MB `Succeeded`）。**游戏正式名称、系列三部/五部、具体硬件档位、预算工时、约 500 人口径与炮兵可玩承诺仍保持未定**。

## 仍待完成

- 外部高模 `.fbx`/`.glb` 资产导入热替换、`Windows` 构建模块与约 500 人跨档位性能实测、主菜单/设置壳层、第 4 轮概念图明史顾问复核及 Steam 商店筹备。
