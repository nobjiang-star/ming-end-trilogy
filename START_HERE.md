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

- **唯一活跃开发主线（ADR-024，2026-11-23 起）**：用户确认停止 Unity 开发，当前唯一开发主线为 WebGL2 / Three.js 网页工程 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/)；原 Unity 6 工程 [unity/SarhuCamp/](./unity/SarhuCamp/)（曾完成 M1 / M2-Grand / ADR-021 垂直切片）保留作历史参考。
- **Demo 优先路线（ADR-026 ~ ADR-028，2026-11-23 ~ 24）**：先将现有第一关（西路杜松军浑河—苏子河口血战）打磨成 8–12 分钟完整 Demo，在此之前冻结新战役关卡、新兵种与剧情扩展（优化方案见 [docs/design/Demo画面与手感优化方案-v1.md](./docs/design/Demo画面与手感优化方案-v1.md)）。
- **最新进展（截至 2026-11-24）**：已完成 **第 0–2 阶段**（固定对比机位与 `?bench=1`、程序化 IBL/高度雾/三层远山/GTAO+ACES+SMAA、军阵分件 PBR/多变体/Morph 动画/无铠战马 4 毛色与缩校燕尾认旗/主旗），验收详情见 [docs/qa/阶段0与阶段1验收报告-2026-11-23.md](./docs/qa/阶段0与阶段1验收报告-2026-11-23.md) 与 [docs/qa/阶段2验收报告-2026-11-23.md](./docs/qa/阶段2验收报告-2026-11-23.md)，总进度看板见 [docs/开发进度与里程碑.md](./docs/开发进度与里程碑.md)。
- **仍未锁定的正式版边界**：游戏正式名称（`ming-end-trilogy` 仅为工作名）、系列三部或五部规模、Steam 正式版最低/推荐硬件配置、预算工期、正式版约 500 人口径与炮兵可操性。
