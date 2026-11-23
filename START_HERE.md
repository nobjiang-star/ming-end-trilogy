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
| Antigravity 写代码（现阶段默认不开工） | [docs/workflows/Antigravity代码流程.md](./docs/workflows/Antigravity代码流程.md) |
| 派单与回收格式 | [docs/workflows/任务派发回收模板.md](./docs/workflows/任务派发回收模板.md) |
| 哪些事实在哪个文件、哪些无法导出 | [docs/handoff/信息覆盖与缺口.md](./docs/handoff/信息覆盖与缺口.md) |
| 设计与史顾原文、概念图 | [docs/design/README.md](./docs/design/README.md)、[docs/history/README.md](./docs/history/README.md)、[assets/concept/README.md](./assets/concept/README.md) |

## 当前阶段

2026-11-23 20:15（UTC+8），用户确认停止 Unity 开发。网页主线位于 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/)，当前第一关与操作见 [STATUS.md](./STATUS.md) ADR-023，开发方向见 ADR-024。

### 历史阶段（M1）

首作已定为 **1619 年萨尔浒之战**，首张切片为 **「萨尔浒山留营受攻」**。已通过 ADR-018 锁定 **Unity 6（URP 3D）** 并完成 **M1 正式垂直切片**（[unity/SarhuCamp/](./unity/SarhuCamp/)，总进度见 [docs/开发进度与里程碑.md](./docs/开发进度与里程碑.md)）；前期 WebGL2 原型保留于 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/)。系列做三部还是五部、游戏正式名称、硬件档位、预算、约 500 人口径与骑炮可玩承诺仍未锁定。
