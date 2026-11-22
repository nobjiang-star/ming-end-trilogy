# round3-pack 补图批次总览

更新时间：2026-11-23 01:33（Asia/Shanghai，UTC+8）
决策依据：[../../../docs/决策记录.md](../../../docs/决策记录.md) ADR-014、ADR-015。
性质：**预制作概念探索，不是历史定装，不是可生产 3D / 贴图 / 动画 / 音效资产，也不扩大已确认的三个步兵可玩原型。** 旧版 A/B/C、A v2 与 `expanded-pack/` 全部保留不覆盖。

本批次规划补图 16 项，实际进展分三类：

- **已落地入库原图（7 张，Antigravity 内置 `image-generator` 生成，分别待审）**：`T03`、`UI01`、`A02`、`A04`、`E02`、`E04`、`E06`（人工总览拼贴见 [contact-sheet.png](./contact-sheet.png)，该拼贴由本地脚本合成，**不是**新的 AI 出图）。
- **已在浏览器 Gemini 生成完成、待从对话补下载原图（7 张）**：`TF01`、`KA01`、`M01`、`M02`、`M03`、`T01`、`T02`（生成于浏览器 Gemini 配额耗尽之前；页面模型「更深入的分析 · 4 Neon」+ 思考「高 · 超级详尽」，Carbon 未启用；页面未单显图像后端，不得把 4 Neon 说成图像后端。因浏览器内点击下载后未落盘至本仓库可读目录，原图文件暂缺，可随时打开下表对话链接点击「下载完整尺寸的图片」，**不额外消耗额度**）。
- **尚未生成（2 张）**：`H01`、`A05`（改由 Antigravity `image-generator` 补出时，因 `gemini-3.1-flash-image` 触达 429 `QUOTA_EXHAUSTED`，配额预计于 **2026-11-23 04:52 UTC+8** 重置；提示词已就绪）。

## 16 项清单

| 槽位 ID | 主题 | 分类与人工标签 | 途径 | 当前状态 | 提示词 / 来源 / 原图 |
| --- | --- | --- | --- | --- | --- |
| TF01 | 目标画面帧（最终实机品质样张） | 【玩法改编】视觉概念，非实机截图 | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./TF01_target_frame_prompt.txt) / [source](./TF01_target_frame_source_record.txt) / [对话](https://gemini.google.com/app/fbf095734fc7434a) |
| KA01 | 商店宣传主视觉方向稿 | 概念方向，非最终宣传图 | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./KA01_key_art_direction_prompt.txt) / [source](./KA01_key_art_direction_source_record.txt) / [对话](https://gemini.google.com/app/b59dfb72ec0efd14) |
| M01 | 混战：林缘接触战 | 【合理复原】战斗概念 | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./M01_melee_forest_edge_prompt.txt) / [source](./M01_melee_forest_edge_source_record.txt) / [对话](https://gemini.google.com/app/91923d795d9f9017) |
| M02 | 混战：营栅后火绳枪齐射 | 【合理复原】战斗概念 | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./M02_melee_matchlock_volley_prompt.txt) / [source](./M02_melee_matchlock_volley_source_record.txt) / [对话](https://gemini.google.com/app/8f3a7bcb1c1f59e2) |
| M03 | 混战：阵线动摇与有序撤离 | 【玩法改编】战斗概念 | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./M03_melee_rout_and_withdrawal_prompt.txt) / [source](./M03_melee_rout_and_withdrawal_source_record.txt) / [对话](https://gemini.google.com/app/bfd7d39bb8a08011) |
| T01 | 明军长兵定装三视图 | `C-复原概念，未定装` | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./T01_ming_spearman_turnaround_prompt.txt) / [source](./T01_ming_spearman_turnaround_source_record.txt) / [对话](https://gemini.google.com/app/aaf18d2ca688e2c1) |
| T02 | 明军火器定装三视图 | `C-复原概念，未定装` | 浏览器 Gemini | 已生成，待补下载原图 | [prompt](./T02_ming_matchlockman_turnaround_prompt.txt) / [source](./T02_ming_matchlockman_turnaround_source_record.txt) / [对话](https://gemini.google.com/app/983eef3fc8a22045) |
| T03 | 后金弓箭兼近战定装三视图 | `C-复原概念，未定装` | Antigravity 内置 | **已入库，待审** | [原图](./T03_laterjin_archer_turnaround_original.jpg) / [prompt](./T03_laterjin_archer_turnaround_prompt.txt) / [source](./T03_laterjin_archer_turnaround_source_record.txt) |
| UI01 | 原创 HUD 与战报风格概念 | UI 概念样张，非最终 HUD | Antigravity 内置 | **已入库，待审** | [原图](./UI01_original_hud_style_original.jpg) / [prompt](./UI01_original_hud_style_prompt.txt) / [source](./UI01_original_hud_style_source_record.txt) |
| H01 | 战马与外部马具共用检查板 | `C-复原概念，未定装` | Antigravity 内置 | **未生成（配额耗尽）** | [prompt](./H01_horse_and_tack_prompt.txt) / [source](./H01_horse_and_tack_source_record.txt) |
| A02 | 西路留营远景炮组氛围占位 | `A-氛围占位，不得据此建模` | Antigravity 内置 | **已入库，待审** | [原图](./A02_camp_artillery_atmosphere_original.jpg) / [prompt](./A02_camp_artillery_atmosphere_prompt.txt) / [source](./A02_camp_artillery_atmosphere_source_record.txt) |
| A04 | 随营药具/弹具与工具占位卡 | `C-复原概念，未定装` | Antigravity 内置 | **已入库，待审** | [原图](./A04_powder_tools_props_original.jpg) / [prompt](./A04_powder_tools_props_prompt.txt) / [source](./A04_powder_tools_props_source_record.txt) |
| A05 | 运载大车/立盾障/壕线模块 | `C-复原概念，未定制式` | Antigravity 内置 | **未生成（配额耗尽）** | [prompt](./A05_cart_shield_trench_modules_prompt.txt) / [source](./A05_cart_shield_trench_modules_source_record.txt) |
| E02 | 吉林崖与界凡渡口独立关系图 | `C-复原概念，未定装` | Antigravity 内置 | **已入库，待审** | [原图](./E02_jilin_cliff_relation_original.jpg) / [prompt](./E02_jilin_cliff_relation_prompt.txt) / [source](./E02_jilin_cliff_relation_source_record.txt) |
| E04 | 辽东早春远景环境层次板 | `C-复原概念，未定装` | Antigravity 内置 | **已入库，待审** | [原图](./E04_far_landscape_layers_original.jpg) / [prompt](./E04_far_landscape_layers_prompt.txt) / [source](./E04_far_landscape_layers_source_record.txt) |
| E06 | 三联天气变体对照（主版/雪寒/审美雪景） | `C-复原概念` + 【玩法改编】变体分标 | Antigravity 内置 | **已入库，待审** | [原图](./E06_weather_variants_original.jpg) / [prompt](./E06_weather_variants_prompt.txt) / [source](./E06_weather_variants_source_record.txt) |

详细看图缺陷与人工分层图注见 [review.md](./review.md)。
