# 1619 萨尔浒山留营受攻 · Unity 6（URP 3D）正式工程（M2-Grand 雪寒山河与骑步七兵种垂直切片）

依据：[../../docs/决策记录.md](../../docs/决策记录.md) **ADR-018、ADR-019、ADR-020**（2026-11-23）。
引擎版本：**Unity `6000.6.10f1`**（URP 17.6.0、New Input System 1.20.1、uGUI 2.6.0、Cinemachine 3.1.7、Unity Pipeline 1.0.1）。
目标平台：Steam Desktop（PC）。

## 打开与试玩

1. **直接运行桌面独立构建包（推荐最快试玩）**：
   ```bash
   open /Users/zhaoliang/Desktop/VERSION1/unity/SarhuCamp/Build/SarhuCamp.app
   ```
   （`Build/` 由 `.gitignore` 排除不入 Git）。
2. 或在 Unity 6（`6000.6.10f1`）打开目录 `unity/SarhuCamp/`，打开场景 `Assets/_Project/Scenes/SarhuCampBattle.unity`，点击顶部 **▶ Play** 即可开玩。

## 战场规模与七大骑步兵种（ADR-020）

- **360×360 辽东崇山峻岭、雪地与半封冻冰河双渡口大战场**（明确标明 **【审美复原变体 · 玩法改编】**，不声称三月初一当日实测积雪深度或整军踏冰，深水航道不可通行，两军围绕 **北浅滩渡口 `z=-55`**、**南浅滩渡口 `z=52`**、**北山口隘道**、**扩建留营 `(-58, 12)`** 与 **西南撤离雪谷** 展开立体机动）。
- **明军（玩家可指挥 9 支编队，共 168 人/骑，4 类兵种）**：
  - `[1][2][3]` **明军长兵（`MingSpearman`，3 队 × 24 = 72 人）**：2.8m 无盾长枪方阵，保持编队（`H`）正面迎击敌骑享有 **2.2 倍反骑伤害克制**。
  - `[4][5]` **明军刀牌步兵（`MingShieldGuard`，2 队 × 20 = 40 人）**：【合理复原】粗藤编暗朱漆圆盾 + 明式弯腰刀，**0.62 高远程防矢减伤**，顶前排掩护长枪与鸟铳。
  - `[6][7]` **明军火绳鸟铳队（`MingMatchlock`，2 队 × 16 = 32 人）**：前装火绳鸟铳 44m 齐射 + 白灰慢漂硝烟，对重甲享有 **1.35 倍破甲伤害**，装填期需步牌护卫。
  - `[8][9]` **明军辽东游骑（`MingCavalry`，2 队 × 12 = 24 骑）**：【合理复原】普通无马铠北方战马（栗红/枣骝/黑褐/青骢 4 色）+ 2.3m 骑兵短枪，高速驰援双渡口、侧背冲锋爆发撞击伤害与士气震慑（**严禁贴「关宁铁骑」标签**）。
- **后金（AI 三波次进攻共 10 支编队，164 人/骑，3 类兵种）**：
  - **后金弓步甲兵（`LaterJinArcher`，4 队 = 72 人）**：毛缘护耳遮发盔，先齐射压制后拔刀近战。
  - **后金重甲步战先锋（`LaterJinHeavyMelee`，3 队 = 48 人）**：【合理复原】黑铁札甲罩深靛青棉甲 + 2.0m 双手长柄重战刀，涉渡正面对决。
  - **后金游骑（`LaterJinCavalry`，3 队 = 44 骑）**：普通无马铠战马、毛缘遮发盔（绝无清中后期金钱鼠尾/半秃辫发）、骑射与拔刀冲锋互斥，分波迂回渡口与北山口包抄。

## 操作说明

- **编队选择**：左键点选 / 拖拽框选明军编队；或点击左侧 9 队宣纸快捷卡 / 按数字键 **`1`–`9`**（支持 `Shift` 加选），按 **`0`** 一键全选在场明军。
- **移动与右键拖拽拉阵线**：**右键点击**地面下达移动指令；**右键按住拖拽**在地面实时拉出淡金阵型展开线与朝向箭头，松开即可按指定正面朝向横向布阵（`IssueMoveLine`）。
- **战术指令**：**`H`** 保持编队（稳固枪墙/盾墙并恢复秩序）；**`Shift+S`** 停止；**`R`** 沿西南峡谷淡金光带撤离（【玩法改编】，已溃散编队不听令，须脱战重整）。
- **7 兵种审模特写**：点击顶部 **「审模[V]」** 或按 **`V`** 近距离 360° 环绕检视单位雕塑与战马模型，按 **`Tab`** 依次轮换检视 **明长枪 → 明刀牌 → 明鸟铳 → 明辽东游骑 → 后金弓步 → 后金重甲先锋 → 后金游骑** 全 7 类兵种。
- **镜头与音效**：`WASD`/方向键平移、`Q/E` 或中键旋转、滚轮缩放、点击右下 200×200 雪山冰河舆图小地图瞬移；`F` 聚焦留营、顶栏「冰河渡口」聚焦双渡口、`M` 开关 20 路 3D 空间音效、`Space` 暂停。

## 模块架构（`Assets/_Project/Scripts/`）

| 模块 | 目录 / 文件 | 职责 |
| --- | --- | --- |
| 核心契约与大地图数学 | `Core/SarhuContracts.cs`、`SarhuTerrainMath.cs`、`SarhuDispatches.cs` | 360×360 雪山冰河双渡口高程/坡度/深水/浅滩/林区确定性函数、7 兵种契约、明史顾问审定的 6 条分层战报与【审美复原变体/玩法改编】说明 |
| 3D 骑步雕塑与 URP 雪山冰河环境 | `Art/SarhuTextureFactory.cs`、`SarhuUnitBuilder.cs`、`SarhuEnvironmentBuilder.cs` | 2048px 大地形贴图、写实五官人脸、7 类兵种与 14 关节四足战马程序化建模（单骨骼多子网格合批 + 远距降频 LOD）、220×220 地形网格、540m 崇山雪峰环、半封冻冰河与 44 块漂流浮冰、双渡口石滩、扩建木栅留营、9 雪顶帐幕、4 篝火、4 风摆军旗、360 株雪松枯木 |
| 大军团战场特效与世界旗标 | `Vfx/SarhuVfxController.cs` | 冬山飘雪、篝火火星炊烟、马蹄踏雪飞溅、白灰慢漂鸟铳硝烟、抛物线插地箭雨、右键拉阵线地面预览与编队上空世界空间旗标 |
| RTS 大军团仿真与三波次 AI | `Sim/SarhuFormations.cs`、`SarhuLaterJinAI.cs`、`SarhuSimulation.cs` | 纯 C# 零渲染依赖：19 队 332 人/骑、双渡口寻路与深水禁行、`O(N)` 空间哈希避让、骑兵冲锋动量爆发、长枪 2.2× 反骑、刀牌 0.62 抗箭、鸟铳 1.35× 破甲、右键拉横阵与三波次后金协同 AI |
| 20 路 3D 空间战场音效 | `Audio/SarhuAudioManager.cs` | 44.1kHz 内存合成 PCM（雪谷寒风冰裂、战马群奔踏雪、冲锋马嘶、渡口踏水、战鼓、鸣金铜锣、错峰鸟铳齐射、箭雨、金铁交击、木梆、号角） |
| 拖拽布阵相机与 9 队刻本 HUD | `Camera/SarhuRtsCameraController.cs`、`UI/SarhuHudController.cs` | New Input System 相机/框选/右键拉阵线/7 兵种审模控制器 + 明代刻本 9 队紧凑 HUD 与 200×200 雪山冰河动态舆图小地图 |
| 主引导器 | `SarhuBootstrap.cs` | 挂载于正式场景 `SarhuCampBattle.unity`，统一接线驱动 332 人/骑全系统 |

## 后续高模资产热替换

将图生 3D / Blender 雕塑导入制成的 Prefab 放入 `Assets/_Project/Resources/Models/` 即可零代码自动替换：
- `MingSpearman.prefab`、`MingShieldGuard.prefab`、`MingMatchlock.prefab`、`MingCavalry.prefab`
- `LaterJinArcher.prefab`、`LaterJinHeavyMelee.prefab`、`LaterJinCavalry.prefab`

## 验收与当前限制（2026-11-23 11:50）

- **编译与运行**：`0 errors / 0 warnings`；Play Mode 全程 `0` 新增 Console Errors；332 单位 + 68 战马 + 环境共 `6,565` 个 Renderer 机器扫描 `DefaultMats=0`、`BrokenOrNonURP=0`；Editor Play Mode 332 单位同屏实测 `~21.8 FPS`；120s 无头仿真 `2.161 ms/step`；macOS 独立构建 `Build/SarhuCamp.app`（80.0 MB）`Succeeded`。
- **Visual Scorecard 六轴（Fix Pass 终审）**：Palette `4.5/5`、Style `4.5/5`、Lighting `4.5/5`、Silhouette `4.5/5`、UI `4.5/5`、Feedback `4.5/5`（全部 ≥ 4.5/5）。
- **限制**：人物与战马目前为高分段程序化 PBR 雕塑（已预留 7 兵种 `Resources/Models/` 热替换槽位）；当前实机验证规模为 332 人/骑（168 明 vs 164 金），**约 500 人同屏口径与跨硬件配置仍未锁定、不得写成 500 人已达标**；炮兵、游戏正式名称、系列三部/五部及预算工时仍保持未定。
