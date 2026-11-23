# 1619 萨尔浒山留营受攻 · Unity 6（URP 3D）正式工程（M1 垂直切片）

依据：[../../docs/决策记录.md](../../docs/决策记录.md) **ADR-018**（2026-11-23）。
引擎版本：**Unity `6000.6.10f1`**（URP 17.6.0、New Input System 1.20.1、uGUI 2.6.0、Cinemachine 3.1.7、Unity Pipeline 1.0.1）。
目标平台：Steam Desktop（PC）。

## 打开与试玩

1. 在 Unity 6（`6000.6.10f1`）打开目录 `unity/SarhuCamp/`，打开场景 `Assets/_Project/Scenes/SarhuCampBattle.unity`，点击 **Play** 即可开玩。
2. 或直接运行桌面独立构建包 `Build/SarhuCamp.app`（`Build/` 由 `.gitignore` 排除不入 Git）。

## 操作说明

- **团队控制**：左键点选 / 拖拽框选明军编队（或点左侧快捷卡 / 按 `1`–`4`，支持 `Shift` 多选）；**右键山坡移动**（多队自动横向错开不堆叠）；`H` 保持编队（强化正面抗冲击与回士气）；`Shift+S` 停止；**`R` 沿西南淡金通路撤离**（【玩法改编】，已溃散编队不听令，须脱战重整）。
- **审模特写**：点击顶部 **「审模特写[V]」** 或按 `V` 近距离 360° 环绕检视 3 类兵种雕塑模型，审模状态下按 `Tab` 轮换查看 **明军长兵 / 明军火绳枪 / 后金弓箭甲兵**。
- **镜头与音效**：`WASD`/方向键平移、`Q/E` 或中键拖拽旋转、滚轮平滑缩放、点击右下舆图小地图瞬移；`M` 开关 3D 空间战场音效、`Space` 暂停、`F` 聚焦留营。

## 模块架构（`Assets/_Project/Scripts/`）

| 模块 | 目录 / 文件 | 职责 |
| --- | --- | --- |
| 核心契约与明史文案 | `Core/SarhuContracts.cs`、`SarhuTerrainMath.cs`、`SarhuDispatches.cs` | 确定性 140×140 萨尔浒山留营地形高度/坡度/区域函数、共享快照/事件契约、明史顾问（`game2`）审定的 5 条分层战报与【玩法改编】结算文案 |
| 3D 雕塑建模与 URP 环境 | `Art/SarhuTextureFactory.cs`、`SarhuUnitBuilder.cs`、`SarhuEnvironmentBuilder.cs` | 512px 程序化 PBR 贴图与全域分色早春地形、20 分段车削盔甲与三步兵分层骨骼动画（明长兵无盾、明火器贴身斜挎与螺旋火绳、后金毛缘遮发与拔刀近战）、不规整绑扎木栅与拒马、5 座粗帆布帐幕、风摆军旗与淡金撤离光带 |
| 战场特效 | `Vfx/SarhuVfxController.cs` | 对象池化白灰慢漂火绳枪硝烟与短促口焰（无火球）、抛物线插地羽箭、扬尘火花、地面秩序与选中指示环及细精致指令箭头 |
| RTS 仿真与后金 AI | `Sim/SarhuFormations.cs`、`SarhuLaterJinAI.cs`、`SarhuSimulation.cs` | 纯 C# 零渲染依赖编队队列、坡度/林缘移速、木栅营口绕行、士气秩序四态、非对称三步兵交战、后金 5 支分波包抄/撤离截击 AI 与局部撤离胜负循环 |
| 3D 空间音效 | `Audio/SarhuAudioManager.cs` | 44.1kHz 内存合成 PCM 波形资产（山风、战鼓、鸣金铜锣、错峰鸟铳齐射回声、箭雨、金铁交击、战报木梆、号角）+ 14 路 3D 空间 `AudioSource` 对象池 |
| RTS 相机与原创 HUD | `Camera/SarhuRtsCameraController.cs`、`UI/SarhuHudController.cs` | New Input System 相机/框选/审模控制器 + `ScreenSpaceCamera` 明代刻本/舆图 uGUI HUD（动态 OS 中文字体零方块、绝无 `OnGUI`） |
| 主引导器 | `SarhuBootstrap.cs` | 挂载于正式场景 `SarhuCampBattle.unity`，统一接线驱动全系统 |

## 后续高模资产热替换

将图生 3D / Blender 雕塑导入制成的 Prefab 放入 `Assets/_Project/Resources/Models/` 即可零代码自动替换：
- `MingSpearman.prefab`
- `MingMatchlock.prefab`
- `LaterJinArcher.prefab`

## 验收与当前限制（2026-11-23）

- **编译与运行**：`0 errors / 0 warnings`；Play Mode 全程 `0` 新增 Console Errors；4312 个 Renderer 机器扫描 `DefaultMats=0`、`BrokenOrStandardShaders=0`。
- **Visual Scorecard 六轴（Fix Pass 终审）**：Palette `4.5/5`、Style `4/5`、Lighting `4/5`、Silhouette `4/5`、UI `4.5/5`、Feedback `4/5`（全部 ≥ 4/5）。
- **限制**：人物近景面部与服饰仍为程序化 PBR 雕塑（已留 `Resources/Models/` 热插槽）；当前验证规模为 52 明 vs 42–66 金，**约 500 人同屏性能仍未压测、不得写成已达标**；骑兵/炮兵、游戏正式名称、系列三部/五部及硬件配置仍保持未定。
