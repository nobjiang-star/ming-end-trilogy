# ming-end-trilogy

> 工作名，仅用于版本库与协作标识，**不是**已确定的游戏正式名称。

仓库地址（个人账户下的私有库）：[https://github.com/nobjiang-star/ming-end-trilogy](https://github.com/nobjiang-star/ming-end-trilogy)

## 项目是什么

这是一项以 **Steam 上架** 为目标的游戏开发工作。总体规划为 **明末三部曲**：用明末历史背景做一组相关作品。三部曲是推荐路线，**系列规模（是否扩为五部）尚未锁定**。

用户已确认：**首作为萨尔浒之战**，关卡取其战役中的战斗，首张切片为 **「萨尔浒山留营受攻」**。目前已完成 **M1 Unity 6（`6000.6.10f1` + URP 3D）正式垂直切片**（见 [unity/SarhuCamp/](./unity/SarhuCamp/) 与 [docs/开发进度与里程碑.md](./docs/开发进度与里程碑.md)），前期 WebGL2 3D 原型保留于 [prototype/sarhu-camp-3d/](./prototype/sarhu-camp-3d/) 作对照。

## 当前文档

- **总开发进度与里程碑**：[docs/开发进度与里程碑.md](./docs/开发进度与里程碑.md)（最直观总览）
- **跨应用接手入口**：[START_HERE.md](./START_HERE.md)（先读）、[AGENTS.md](./AGENTS.md)（操作规范）、[docs/handoff/状态与交接.md](./docs/handoff/状态与交接.md)
- **Unity 6 正式工程说明**：[unity/SarhuCamp/README.md](./unity/SarhuCamp/README.md)
- 状态：[STATUS.md](./STATUS.md)
- 设计：[docs/design/README.md](./docs/design/README.md)
- 史顾策划与来源限制：[docs/history/README.md](./docs/history/README.md)
- 概念图：[assets/concept/](./assets/concept/)（含第一轮 A/B/C、A v2 与 2026-11-23 扩展包；均为概念探索，不是可生产 3D 资产；扩展包中的骑兵/炮兵不扩大可玩原型）
- 角色说明：[docs/agents/README.md](./docs/agents/README.md)
- 工作流：[docs/workflows/Gemini网页素材流程.md](./docs/workflows/Gemini网页素材流程.md)、[docs/workflows/Antigravity代码流程.md](./docs/workflows/Antigravity代码流程.md)、[docs/workflows/任务派发回收模板.md](./docs/workflows/任务派发回收模板.md)
- 决策记录：[docs/决策记录.md](./docs/决策记录.md)
- 边界与待定项：[docs/项目边界与待定项.md](./docs/项目边界与待定项.md)
- 信息覆盖与无法导出项：[docs/handoff/信息覆盖与缺口.md](./docs/handoff/信息覆盖与缺口.md)

## 当前边界（已定与未定项摘要）

- **已确认技术与切片范围**（ADR-017/018）：首张切片已启用明军少量火绳枪占位（含白灰硝烟与齐射音效）；正式开发引擎已锁定 **Unity 6 (`6000.6.10f1`) + URP 3D**（目标 Steam Desktop）。

以下事项仍未锁定，不得当作已拍板的全部范围：

- 游戏正式名称
- 是否把三部曲定为唯一规模（五部只是扩展候选）
- 具体最低/推荐硬件配置、预算与工时
- 约 500 人规模目标：尚未确认是同场总量还是单方人数；不得写成已达标或史实编制

完整清单见 [docs/项目边界与待定项.md](./docs/项目边界与待定项.md)。

## 团队

| 角色 | 职责 |
| --- | --- |
| game0 总控（game 0 · 总策划师） | 收拢需求、协调分工、整合结论、维护本仓库事实源 |
| game1 工作室 | 制作与工程实现相关支持 |
| game2 明史顾问 | 明末历史依据、史料分层与考据建议 |
| game3 RTS 专家 | RTS 战术、系统与 AI 架构建议 |

成员之间不擅自直接联系或转派任务；需要协作时由 game0 总控统一派单并收回结论。可复制的角色说明与原始安全字段快照见 [docs/agents/README.md](./docs/agents/README.md)。

## 开发与托管约定

- **代码与文档的唯一事实源**：GitHub 私有仓库 https://github.com/nobjiang-star/ming-end-trilogy 。
- **开发工具**：Google 官方 Antigravity CLI（`agy`），安装在团队持久 Linux 云主机上，不用其他 coding agent 或 CLI 冒充该工作流。
- **视觉概念**：以浏览器 Gemini 探索为主，额度耗尽并经用户授权时可在来源记录中如实区分其他授权生成途径；结果仍是概念图，不是网格或实机截图；经明史顾问审校后，定装与目标画面帧允许由人类画师定稿（ADR-014/015/016）。
- **重要决定**：随时写入本仓库的团队规范或决策记录，不以聊天记录替代。
- **今后所有项目**：纳入 Git 托管，凭据与密钥不得进入仓库。论文 PDF、大段网页录文与出图页面截图不入库。

规范细节见 [docs/团队规范.md](./docs/团队规范.md)。环境安装与验证见 [docs/环境搭建与验证.md](./docs/环境搭建与验证.md)。其他应用接手时的工具路径见 [docs/workflows/](./docs/workflows/)。
