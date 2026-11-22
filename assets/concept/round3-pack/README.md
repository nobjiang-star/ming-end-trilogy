# round3-pack 补图批次总览（16/16 已全部落盘，分别待审）

更新时间：2026-11-23 01:52（Asia/Shanghai，UTC+8）
决策依据：[../../../docs/决策记录.md](../../../docs/决策记录.md) ADR-014、ADR-015、ADR-016。
性质：**预制作概念探索，不是历史定装，不是可生产 3D / 贴图 / 动画 / 音效资产，也不扩大已确认的三个步兵可玩原型。** 旧版 A/B/C、A v2 与 `expanded-pack/` 全部保留不覆盖。

本批次规划补图 **16 项已全部落盘入库**，人工 4×4 总览拼贴见 [contact-sheet.png](./contact-sheet.png)（由本地脚本合成，**不是**新的 AI 出图）：

- **Antigravity 内置 `image-generator` 生成（7 张，`1376×768` JPEG，ADR-015）**：`T03`、`UI01`、`A02`、`A04`、`E02`、`E04`、`E06`。
- **用户本机 ChatGPT 图像接口生成（9 张，`2048×2048` PNG，经 `~/Desktop/draw.sh` / `gpt-image-2` / `SIZE=2K`，ADR-016）**：`TF01`、`KA01`、`M01`、`M02`、`M03`、`T01`、`T02`、`H01`、`A05`。（脚本、密钥与端点留在本机不入库；此前浏览器 Gemini 曾生成过前 7 项的历史对话链接仍保留在各自 `*_source_record.txt` 作溯源。）

## 16 项完整清单

| 槽位 ID | 主题 | 分类与人工标签 | 落盘来源 | 状态 | 文件链接 |
| --- | --- | --- | --- | --- | --- |
| TF01 | 目标画面帧（最终实机品质样张） | 【玩法改编】视觉概念，非实机截图 | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./TF01_target_frame_original.png) / [prompt](./TF01_target_frame_prompt.txt) / [source](./TF01_target_frame_source_record.txt) |
| KA01 | 商店宣传主视觉方向稿 | 概念方向，非最终宣传图 | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./KA01_key_art_direction_original.png) / [prompt](./KA01_key_art_direction_prompt.txt) / [source](./KA01_key_art_direction_source_record.txt) |
| M01 | 混战：林缘接触战 | 【合理复原】战斗概念 | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./M01_melee_forest_edge_original.png) / [prompt](./M01_melee_forest_edge_prompt.txt) / [source](./M01_melee_forest_edge_source_record.txt) |
| M02 | 混战：营栅后火绳枪齐射 | 【合理复原】战斗概念 | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./M02_melee_matchlock_volley_original.png) / [prompt](./M02_melee_matchlock_volley_prompt.txt) / [source](./M02_melee_matchlock_volley_source_record.txt) |
| M03 | 混战：阵线动摇与有序撤离 | 【玩法改编】战斗概念 | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./M03_melee_rout_and_withdrawal_original.png) / [prompt](./M03_melee_rout_and_withdrawal_prompt.txt) / [source](./M03_melee_rout_and_withdrawal_source_record.txt) |
| T01 | 明军长兵定装三视图 | `C-复原概念，未定装` | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./T01_ming_spearman_turnaround_original.png) / [prompt](./T01_ming_spearman_turnaround_prompt.txt) / [source](./T01_ming_spearman_turnaround_source_record.txt) |
| T02 | 明军火器定装三视图 | `C-复原概念，未定装` | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./T02_ming_matchlockman_turnaround_original.png) / [prompt](./T02_ming_matchlockman_turnaround_prompt.txt) / [source](./T02_ming_matchlockman_turnaround_source_record.txt) |
| T03 | 后金弓箭兼近战定装三视图 | `C-复原概念，未定装` | Antigravity 内置 | 已入库，待审 | [原图](./T03_laterjin_archer_turnaround_original.jpg) / [prompt](./T03_laterjin_archer_turnaround_prompt.txt) / [source](./T03_laterjin_archer_turnaround_source_record.txt) |
| UI01 | 原创 HUD 与战报风格概念 | UI 概念样张，非最终 HUD | Antigravity 内置 | 已入库，待审 | [原图](./UI01_original_hud_style_original.jpg) / [prompt](./UI01_original_hud_style_prompt.txt) / [source](./UI01_original_hud_style_source_record.txt) |
| H01 | 战马与外部马具共用检查板 | `C-复原概念，未定装` | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./H01_horse_and_tack_original.png) / [prompt](./H01_horse_and_tack_prompt.txt) / [source](./H01_horse_and_tack_source_record.txt) |
| A02 | 西路留营远景炮组氛围占位 | `A-氛围占位，不得据此建模` | Antigravity 内置 | 已入库，待审 | [原图](./A02_camp_artillery_atmosphere_original.jpg) / [prompt](./A02_camp_artillery_atmosphere_prompt.txt) / [source](./A02_camp_artillery_atmosphere_source_record.txt) |
| A04 | 随营药具/弹具与工具占位卡 | `C-复原概念，未定装` | Antigravity 内置 | 已入库，待审 | [原图](./A04_powder_tools_props_original.jpg) / [prompt](./A04_powder_tools_props_prompt.txt) / [source](./A04_powder_tools_props_source_record.txt) |
| A05 | 运载大车/立盾障/壕线模块 | `C-复原概念，未定制式` | ChatGPT (`gpt-image-2`, 2K) | 已入库，待审 | [原图](./A05_cart_shield_trench_modules_original.png) / [prompt](./A05_cart_shield_trench_modules_prompt.txt) / [source](./A05_cart_shield_trench_modules_source_record.txt) |
| E02 | 吉林崖与界凡渡口独立关系图 | `C-复原概念，未定装` | Antigravity 内置 | 已入库，待审 | [原图](./E02_jilin_cliff_relation_original.jpg) / [prompt](./E02_jilin_cliff_relation_prompt.txt) / [source](./E02_jilin_cliff_relation_source_record.txt) |
| E04 | 辽东早春远景环境层次板 | `C-复原概念，未定装` | Antigravity 内置 | 已入库，待审 | [原图](./E04_far_landscape_layers_original.jpg) / [prompt](./E04_far_landscape_layers_prompt.txt) / [source](./E04_far_landscape_layers_source_record.txt) |
| E06 | 三联天气变体对照（主版/雪寒/审美雪景） | `C-复原概念` + 【玩法改编】变体分标 | Antigravity 内置 | 已入库，待审 | [原图](./E06_weather_variants_original.jpg) / [prompt](./E06_weather_variants_prompt.txt) / [source](./E06_weather_variants_source_record.txt) |

全 16 张逐张看图审校结论与人工分层图注见 [review.md](./review.md)。
