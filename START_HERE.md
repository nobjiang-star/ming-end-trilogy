# 从这里开始

本仓库是该项目的**唯一事实源**。其他应用或人员接手时，只读本仓库即可了解项目、角色、决策、文件、进度、缺口、工具路径和下一步，不必依赖任何聊天记录。

- 工作名 `ming-end-trilogy` 只用于版本库与协作，**不是**已确定的游戏正式名称。
- 私有仓库：https://github.com/nobjiang-star/ming-end-trilogy
- 交接包入库时间：2026-11-23 00:46（Asia/Shanghai，UTC+8）。详见 [docs/决策记录.md](./docs/决策记录.md) ADR-013。

## 先读（约 10 分钟）

1. [AGENTS.md](./AGENTS.md) — 各应用通用的操作规范与分层阅读
2. [docs/handoff/状态与交接.md](./docs/handoff/状态与交接.md) — 已完成、未做、关键决定、未决项与验收方式
3. [STATUS.md](./STATUS.md) 与 [docs/项目边界与待定项.md](./docs/项目边界与待定项.md)

## 按需再读

| 需要 | 去读 |
| --- | --- |
| 把四个角色配置到其他应用 | [docs/agents/README.md](./docs/agents/README.md) 与各 `role-brief` |
| 一条可粘贴的接手提示词 | [docs/handoff/单次粘贴接手提示词.md](./docs/handoff/单次粘贴接手提示词.md) |
| 浏览器 Gemini 出图 / 检索 | [docs/workflows/Gemini网页素材流程.md](./docs/workflows/Gemini网页素材流程.md) |
| Antigravity 写代码（须依决策边界授权） | [docs/workflows/Antigravity代码流程.md](./docs/workflows/Antigravity代码流程.md) |
| 派单与回收格式 | [docs/workflows/任务派发回收模板.md](./docs/workflows/任务派发回收模板.md) |
| 哪些事实在哪个文件、哪些无法导出 | [docs/handoff/信息覆盖与缺口.md](./docs/handoff/信息覆盖与缺口.md) |
| 设计与史顾原文、概念图 | [docs/design/README.md](./docs/design/README.md)、[docs/history/README.md](./docs/history/README.md)、[assets/concept/README.md](./assets/concept/README.md) |

## 当前阶段

- **唯一活跃及后续开发主线（ADR-024 / ADR-036）**：唯一活跃开发与后续迭代工程为 WebGL2 / Three.js 网页版 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/)；原 `unity/SarhuCamp/` 目录已按 ADR-036 从当前工作树移除，历史记录留存于 Git 提交。
- **Demo 优先路线（ADR-026 ~ ADR-035）**：先将第一关（西路杜松军浑河—苏子河口 30 分钟慢速拉锯）及独立演武校场新手训练场打磨成完整 Demo，在此之前冻结新战役关卡、新兵种与剧情扩展（优化方案见 [docs/design/Demo画面与手感优化方案-v1.md](./docs/design/Demo画面与手感优化方案-v1.md) 与 [docs/design/第一关综合重设计方案-Gemini-v2.md](./docs/design/第一关综合重设计方案-Gemini-v2.md)）。
- **最新进展（截至 2026-11-24）**：已完成 **第 0–2 阶段、ADR-029 性能止血与可玩性重塑、ADR-031 音效重构、ADR-033 30 分钟包 A 物理重构、ADR-035 独立新手演武校场地图、ADR-036 移除 Unity 工程目录**，当前进展详见 [STATUS.md](./STATUS.md) 与 [docs/开发进度与里程碑.md](./docs/开发进度与里程碑.md)。
- **仍未锁定的正式版边界**：游戏正式名称（`ming-end-trilogy` 仅为工作名）、系列三部或五部规模、Steam 正式版最低/推荐硬件配置、预算工期、正式版约 500 人口径与炮兵可操性。
- **平台节奏（2026-11-25，t36u / t39u）**：网页品质优先；Meta 后置；Steam 为后续发行目标；当前不做桌面封装或 XR。网页优先不等于换引擎。圆桌评审整合（**建议尚未批准实施**）见 [docs/reviews/2026-11-25-网页产品评审整合.md](./docs/reviews/2026-11-25-网页产品评审整合.md)。
- **已验收并入库的开局改法（2026-11-26，ADR-046）**：第一关改为「先行军再遭遇突袭」，不再开局全军挤在东半岛台地；设计说明见 [docs/design/2026-11-26-第一关开局先行军遭遇突袭.md](./docs/design/2026-11-26-第一关开局先行军遭遇突袭.md)。已随 [PR #1](https://github.com/nobjiang-star/ming-end-trilogy/pull/1) 合并入 `main`（`941d785`）。此项不包括整份十四条整改清单，也不把开局写成史实复原。
- **已拍板的第一关大地图重做（2026-11-26，t55u）**：否定继续守 360 m 小图做小修；第一关按 `960 m × 960 m` 大纵深、消除超人爬坡、单局 ≥ 30 分钟、暂不做战争迷雾、补石头/小溪/树木/杂草重做。整合方案见 [docs/design/2026-11-26-第一关大地图纵深与30分钟节奏重做方案.md](./docs/design/2026-11-26-第一关大地图纵深与30分钟节奏重做方案.md)。云端用反重力开发，查细节用 Gemini，由 Grok Bot 做 1 倍速实机验收。训练场维持原小图。
- **阶段 1 已合入 `main`（2026-11-26，`dbf8550`）**：960 m 缓坡烘焙骨架、步/骑坡度红线、镜头/阴影与小地图已按批复合并。官方地貌实查笔记已归档：[docs/design/2026-11-26-萨尔浒战场官方地形地貌实查笔记.md](./docs/design/2026-11-26-萨尔浒战场官方地形地貌实查笔记.md)。阶段 2（雪地残雪、岩石、溪流、树木、杂草与 30 分钟五阶段节奏/行军态）正在 `feat/sarhu-960m-phase2` 开发，未经总控验收不得合并 `main`。
- **单分支收口与纪律（2026-11-27，ADR-050）**：全库已以最新整合线 `feat/sarhu-unified-fix`（`c846cd7`）为准快进合入 `main`，并已清理本地与远端其余全部历史/开发分支（含 `feat/sarhu-960m-phase2`、`feat/ming-doctrine-combat-rework`、`feat/arch-60fps-p1` 等）。**目前仓库仅保留 `main` 唯一分支；未经用户明确要求新建分支，严禁擅自新建任何分支**。
