# 1619 萨尔浒之战 · 浑河血战（WebGL2 / Three.js 唯一开发主线）

依据：[决策记录](../../docs/决策记录.md) **ADR-022 ~ ADR-036**（2026-11-23 ~ 2026-11-24）。  
性质：**唯一活跃开发主线（WebGL2 / Three.js 轻量化实战 Demo，后续版本继续基于网页端开发），优先打磨第一关为完整可玩 Demo（ADR-026），不构成正式版 Steam 最低/推荐硬件定论或约 500 人口径最终结论；原 Unity 6 工程已按 ADR-036 从工作树移除（历史记录留存于 Git 提交）。**

---

## 快速启动与构建

```bash
cd prototype/sarhu-camp-3d
npm install
npm run dev
```

浏览器打开 Vite 本地地址（默认 `http://127.0.0.1:5173/`；联调演示亦可指定端口如 `5181`）。

生产类型检查、单元测试、仿真基准与打包验证：

```bash
npm run typecheck
npm test
npm run bench:sim
npm run build
```

可在 URL 叠加 `?worker=0` 强制退回主线程确定性同步仿真（`?shot=`、`?ff=`、`?bench=1` 亦自动启用同步模式；默认采用 ES Module Web Worker 后台仿真 + Transferable SoA 渲染缓冲）。

---

## 核心战场与历史边界（1619 萨尔浒西路 · 第一关）

- **真实地理二方位（ADR-023）**：`360×360` 浑河（东北→西南）与苏子河（东南→西北）Y 形交汇河谷，含西端抚顺关、河西高滩滞留偏厢车与 6 门静态大将军/大型佛郎机炮叙事摆设、南岸萨尔浒山大营、东岸先锋台地与东北界藩吉林崖。
- **7 类骑步多兵种与四阶段剧本**：明军东岸先渡先锋 9 营（无盾长枪、圆盾腰刀、前装火绳鸟铳、无马铠辽东游骑）vs 后金八旗及重甲巴牙喇 10 队三波次合围；完整演绎滞重强渡、吉林崖惊变、午后狂风起沙与入夜「明兵举火」、以及苏子河口四面合围。
- **史料红线**：
  - 严禁可操炮兵、红夷大炮、关宁铁骑、乌真超哈、京师三大营、清中后期剃发长辫/官服与马铠；勘正东路主将名误字「刘绖→刘綎」。
  - 辽东雪地与半封冻冰河在呈现与提示中标明 **【审美复原变体 · 玩法改编】**；局部脱离突围标明 **【玩法改编】**，历史西路总败局不变；杜松不在萨尔浒山留营。

---

## 键鼠操作指南（核对 `src/main.ts`）

- **选择与侦察**：
  - 左键直接点击战场中各营头顶的 **3D 世界编队旗牌**，或左键点地/拖拽框选明军先锋编队（按 `Shift` 加选）；快捷键 `1`–`9` 选定对应编队（快速双击定位镜头）；`Ctrl+A` / `Cmd+A` 全选先锋。
  - 左键点击敌方阵形或敌方世界旗牌查看只读敌情侦察卡。
- **战术指令**：
  - **右键点击地面**移动（带金色扩散脉冲与行军线，抵达后自动转入守阵）；**右键点击敌方编队或敌方世界旗牌**直接集火/追击/骑兵冲锋。
  - **右键按住拖拽**：多选时沿拖线展开整条军阵线；单队时动态调节队形列宽与朝向。
  - `H` 固守阵线 · `C` 全速冲锋 · `T` 集火索敌 · `X` 就地止步 · `R` 沿西南通路突围撤离（【玩法改编】）；亦可正面击溃在场八旗主力达成 **东岸血战破围【玩法改编】**。
  - `Z` 轮换四型阵法（横阵 / 密阵 / 散阵 / 步兵四面圆阵·骑兵楔形突击阵）；`N` 切换鸟铳自由射击/停火留弹。
- **相机、审模与战局**：
  - `WASD` / 方向键平移镜头；`Q` / `E`、鼠标中键拖拽或 `Alt+左键` 拖拽旋转俯仰；滚轮缩放；点击右下舆图小地图快速跳转。
  - `F` 聚焦东岸先锋 · `G` 聚焦浑河—苏子河渡口 · `B` 聚焦萨尔浒大营。
  - `V` 开关 7 兵种高精审模特写模式（顶部按钮切换上下兵种）；`Space` 暂停/继续（战前简报弹窗下按 `Space`/`Enter` 或点「击鼓出战」开战）；**`[` / `]` 键或顶部 `1×` 按钮循环切换 `1× / 2× / 4×` 推演倍速**（默认 `1×` 为 30 分钟真实慢速行军与交战节奏）。
  - **`F1` 键或顶部 `引导` 按钮（双场景分流，ADR-035）**：
    - **独立新手训练场（`辽东演武校场 · 攻寨教学`，`scenario: 'training'`）**：首次战前简报点击「前往新手训练场」（或随时从顶栏/速查表切入）进入独立 `192×148` 开阔练兵校场，由西向东指挥明军 **演武四营方阵（长枪、刀盾、火绳鸟铳、边镇精骑共 122 人/骑）** 完成「巡视校场 → 点将编队 → 行军拉阵 → 阵法军令 → 破敌攻寨」5 步操演，击溃 3 队假想敌守军并占领东侧敌军木寨达成 `TRAINING_VICTORY`，随后可点「开赴浑河实战（第一关）」无缝进入正式战场。
    - **第一关正式战场（`1619 萨尔浒·浑河`，`scenario: 'sarhu'`）**：`F1` 或顶部 `引导` 仅打开**不暂停战局**的 2×2「键位速查表」，内附「前往新手训练场」跳转入口；完成后记录于 `localStorage`（`sarhu_tutorial_done_v1`），简报切换为「击鼓出战 / 重温新手训练场」。
  - 顶部 HUD 提供三档实时画质与兵力规模切换（`流畅600` / `千人1200` 默认 / `大战2400`）、`1×/2×/4×` 倍速按钮、3 枚战术目标实时徽章、默认折叠的军情卷轴与 5 秒新报提示、`引导` / `进入实战` 入口、静音及重开战局。

### 调试与对比机位 URL 参数

支持在地址栏叠加以下只读验证参数（见 `applyUrlQueryParams`）：

- `?tier=smooth|standard|ultra`：指定渲染/规模档位（`0.25x / 0.5x / 1.0x`）；
- `?scenario=training|sarhu`：直达独立新手演武校场或第一关萨尔浒战场；
- `?shot=1..5`：切换至 5 个确定性对比机位（开局全景 / 中央渡口 / 长枪方阵 / 骑兵冲阵 / 吉林崖远景），可叠加 `?ff=<秒>` 快进阶段或 `?hud=0` 隐藏 UI；
- `?bench=1&benchSec=<秒>`：启动定长基准压测并在左上角输出 `#bench-overlay`；
- `?post=0` / `?gtao=1`：旁路后期链或仅在 `ultra` 档显式启用 GTAO；
- `?inspect=<unitType>` / `?pause=0|1` / `?tutorial=1|0`：直达审模兵种、控制初始暂停状态，或强制开启/抑制开局新手引导。

---

## 模块架构与外部素材槽位

| 模块 | 路径 | 职责 |
| --- | --- | --- |
| 入口总装与控制 | `src/main.ts` | WebGL2 渲染器、太阳跟随投影、开局简报与前线镜头、微震动、三档切换与主循环 |
| 大气光照与后期 | `src/assets/atmosphereAndPost.ts` | 程序化阴天雪野 PMREM IBL、HDRI 加载、河谷高度雾、`smooth/standard` 原生前向直出、`ultra` 后期链 |
| 士兵与战马雕塑 | `src/assets/unitModels.ts` | 7 兵种双变体雕塑、`army` 级轻量化网格（步 <700 / 骑 <1000 面）、薄片标记与 `V` 单兵高精审模 |
| 实例化军阵渲染 | `src/assets/instancedArmy.ts` | 56 桶实例化、`FrontSide`+薄片双面烘焙、4/3 帧位置 Morph、14m 视锥剔除、软接触阴影与受击后仰闪白 |
| 地形、水冰与营寨 | `src/assets/terrainAndProps.ts`、`textures.ts` | 宽平底浅滩、水面 bump 滚动、GPU 顶点波浪主旗、三层远山环、滞重炮车与萨尔浒营栅 |
| 战场特效与认旗 | `src/assets/vfx.ts` | GPU Billboard 粒子合批池（704+240）、360 合批羽箭与尾迹、320 雪地印渍、16 指令脉冲环与燕尾认旗 |
| 零耦合战术仿真 | `src/sim/`、`src/shared/` | `contracts.ts`、`dispatches.ts`、`formations.ts`、`aiController.ts`、`simulation.ts`（含击退/盾屏/三阶段目标） |
| 音效、UI 与量尺 | `src/audio/soundEngine.ts`、`src/ui/`、`src/qa/` | 2.2s 山谷混响、相机右轴 3D 声像、五层零 GC 音床、WaveShaper/FM 拟音、配乐热加载槽位、刻本 HUD、6 步互动新手引导（`tutorial.ts`）与五机位 |

- **CC0 / 外部模型与音频热插槽**（默认全程序化，零 404 静默降级）：
  - 环境图槽位：[`public/hdri/manifest.json`](./public/hdri/manifest.json) · 第三方资源登记见 [`public/THIRD_PARTY.md`](./public/THIRD_PARTY.md)；
  - `.glb` 高模槽位：[`public/models/README.md`](./public/models/README.md)（由 `src/assets/glbRegistry.ts` 自动探测）；
  - 音频热加载槽位：[`public/audio/manifest.json`](./public/audio/manifest.json)（双阶段配乐 3.5s 交叉淡入 + 可选 SFX 覆盖；未放盘 `.mp3` 时由程序化战鼓寒风底乐自动兜底，转存指引见 [`public/audio/SOURCE_AND_PROMPTS.md`](./public/audio/SOURCE_AND_PROMPTS.md)）。

---

## Demo 优化进度与实测结论（ADR-026 ~ ADR-037）

按 [Demo画面与手感优化方案-v1.md](../../docs/design/Demo画面与手感优化方案-v1.md) 与 [V2架构调研与重构方案.md](../../docs/design/V2架构调研与重构方案.md) 推进后，现已在 `v1.0.0` 基线完成 **ADR-035（独立新手训练场地图与攻寨教学）**、**ADR-036（移出 Unity 工程）** 与 **ADR-037（V2 `2.0.0-alpha.1` 引擎架构重构一期）**：

- **已完成 ADR-037「V2 引擎架构重构一期（Worker 离主线程 + SoA 缓冲 + 引擎核解耦）」**：
  - 抽离 `src/engine/` 8 个纯引擎模块（`TypedEventBus`、`FixedTimestepClock`、`ScenarioRegistry`、`SoldierRenderBuffer`、`RtsCameraController`、`RtsInputController`、`simWorker.ts`、`simClient.ts`）与 `src/sim/unitProfiles.ts`；[`instancedArmy.ts`](./src/assets/instancedArmy.ts) 与 [`soundEngine.ts`](./src/audio/soundEngine.ts) 接入零分配 `TypedArray` 更新与 `sampleTerrainNormalInto`；启用 TS `noUnusedLocals/noUnusedParameters`、Vite `vendor-three` 分包及 `tests/*.test.ts` 自动化回归与 `bench:sim`。
  - **已实测验证（2026-11-24）**：`npm run build` 0 错 0 警告（`2.76s`，主应用 `408.08 kB` / gzip `125.73 kB` + `vendor-three` `639.50 kB` + `simWorker` `100.25 kB`）；`npm test` `7/7` 通过；`npm run bench:sim`（300 步）`0.5x` 提速 **`39.7%`**（`8.489 -> 5.122 ms/step`）；内置浏览器实测默认 `Worker` 模式（含训练场 `1440×900` / `1280×720` 全 HUD `0` 重叠、5 步攻寨夺旗、跳转萨尔浒与不暂停键位速查表）及 `?worker=0&shot=1` `Sync` 兜底模式全程 `0` 报错，并完成实机截图看图复核。

- **已完成 ADR-035「独立新手训练场地图（辽东演武校场 · 攻寨教学）」（替代 ADR-034 战场内叠加引导）**：
  - 将新手引导从萨尔浒主战场剥离为独立 `ScenarioId`（`'sarhu' | 'training'`）：新增 [`buildTrainingEnvironment`](./src/assets/terrainAndProps.ts)、[`TRAINING_WORLD`](./src/shared/contracts.ts)、[`invalidateTerrainCache`](./src/sim/formations.ts)、[`TRAINING_DISPATCHES`](./src/shared/dispatches.ts)、专属 4 营明军方阵 vs 3 队木寨守军与东侧木寨旗台占领机制（`trainingCampCapture` -> `TRAINING_VICTORY`），并在萨尔浒主战场将 `F1`/`引导` 收敛为不暂停战局的 2×2 键位速查表。
  - **已实测验证（2026-11-24）**：`npm run build`（`tsc --noEmit && vite build`）0 报错通过；1619 史料红线扫描无新增违规词；无头双场景仿真测试通过（`'training'` @ `0.5` 缩放 `77.85s` / `1557` 步达成 `TRAINING_VICTORY` 占领 `100%`，`0` NaN、`0` 深水违规；切回 `'sarhu'` 后 `0.5x` `501/120/261`、`1.0x` `1000/240/520` 编制完整无损），并已于 V2 浏览器实机完成 `1440×900` / `1280×720` 零重叠、5 步攻寨夺旗与截图看图复核。

- **已完成 ADR-034「6 步实时互动新手引导与键位速查表」**：
  - 新增 [`src/ui/tutorial.ts`](./src/ui/tutorial.ts)、顶栏 `引导`（`F1`）入口、战前简报引导/跳过分流、古铜编钟轻柔步进音效（`playTutorialStep`）、世界旗牌与 HUD 聚光脉冲及 2×2 键位速查表，并支持 `?tutorial=1|0` 与 `localStorage` 首次记忆（`sarhu_tutorial_done_v1`）。
  - **终版实测结果（2026-11-24 22:05）**：`npm run build` 0 错（`2.14s`，JS `999.50 kB / gzip 299.04 kB`，CSS `33.84 kB / gzip 7.30 kB`）；1619 史料红线扫描 `0` 命中；内置 `webview_browser` `http://127.0.0.1:5181/` 实机走完 6 步互动、2×2 速查表、`恢复 1× 投入实战`、`引导` 开关与刷新持久化全部通过，`1440×900` 与 `1280×720` 顶栏 `13` 钮均单行不溢出且引导卡与全 HUD 面板 `0×0` 重叠（`0` 控制台报错，`35/35` 与 `50/50` 网络请求全部 200）。

- **已完成 ADR-033「30 分钟慢速推进与包 A 战斗力学重构」**：
  - **30 分钟真实慢速与 `1×/2×/4×` 倍速**：四爆发点战报/增援与天变夜战全盘拉长为 `1,800s`（`0 / 330 / 750 / 1140 / 1440s`）；步兵行军 `1.42–1.80 m/s`（硬上限 `2.15 m/s`、冲锋 `2.55 m/s`）、骑兵平跑 `3.45–3.70 m/s`（硬上限 `4.4 m/s`、冲锋 `6.2 m/s`），保留指数衰减防滑冰击退、`[ / ]` 顶栏倍速、25% 前簇寻路、等高线滑移与渡口过河收口。
  - **战斗物理与士气系统**：`mass` 质量加权 3.0m 空间排斥与法向阻尼；渐进护甲 $A_{eff}/(A_{eff}+36)$、火绳距衰破甲、重甲抗箭 `0.62x`、方向扇区盾格挡与藤牌盾屏、近战前摇结算、长枪迎击骑兵动能吸收 $\eta_{stop}$ 与 `0.45s` 失衡防穿透、6 维士气迟滞缓冲+疲劳惩罚。
  - **终版实测结果（2026-11-24 19:35）**：`npm run build` 0 错（`2.06s`，`index-_MMBHC_v.js` `975.25 kB / gzip 292.58 kB`）；**1,800s（36,000 步）无头全流程仿真**均步 `2.188 ms`，`0` 落水/`0` NaN/`0` Y 差，步兵纯步 `<= 2.15 m/s`、骑兵平跑 `<= 4.39 m/s`，交战持续至第 30 分钟歼敌 `553`、明军存 `320/501`，`540s` 撤离 `196.9s` 撤出 `418` 人（`EVACUATED_PARTIAL`）；内置 `webview_browser` `1440×900` 实机 `http://127.0.0.1:5173/` 点击「击鼓出战」、`1× -> 2× -> 4× -> 1×` 切换与快捷键响应正常，`50/50` 网络请求 200、`0` 报错（`769px` 极窄窗顶栏单行右侧按钮会溢出视口，桌面请使用 `1280×720` / `1440×900`+）。
- **已完成 ADR-029「性能止血与可玩性重塑」（[验收报告](../../docs/qa/性能止血与可玩性重塑验收报告-2026-11-24.md)）**：
  - **渲染止血**：`army` 步兵 410–628（含薄片双面 444–662）面、骑兵 722–908（768–954）面；`FrontSide` + 14m 视锥剔除 + 软接触阴影 + `smooth/standard` 原生前向直出；`vfx.ts` 全面 GPU 合批、主旗 GPU 顶点波浪零法线重算。
  - **玩法重塑**：宽平底防淹没浅滩 + 恒定 16m 缓岸坡 + `-0.25` 严格深水防线；击退溅射、长枪拒马反制、前排优先远射与盾屏掩护；战前「击鼓出战」简报（激活环境音）、3D 世界编队旗牌交互、三阶段目标、`TACTICAL_BREAKTHROUGH` 破围结局与 `甲/乙/丙` 评级。
- **已完成 ADR-031「战场音效重构与配乐热加载槽位」**：
  - **声学与五层实时声景**：新增主控压限、`2.2s` 山谷卷积混响、`camYaw` 右轴投影 3D 声像与空气吸收低通；新增零 GC `updateBattlefieldBeds` 连续驱动朔风/谷啸、浑河—苏子河浅滩流水、近战喧嚣、骑兵 LFO 蹄声与行军甲叶律动；同步 `vfx.ts` 箭支飞行时间落矢音，补全 `ATTACK`、`CHARGE`、`WITHDRAW`（鸣金收兵）与点将/变阵/鸟铳开关/目标/结局拟音，内置 `./audio/manifest.json` 3.5s 切曲及程序化底乐兜底。
  - **最近构建与内置浏览器核验（2026-11-24 16:50，终版代码实测）**：`npm run build`（`tsc --noEmit && vite build`）`0` 报错（`2.65s`，JS `965.95 kB / gzip 289.46 kB`，CSS `28.90 kB / gzip 6.54 kB`）；内置 `webview_browser` 验证 `http://127.0.0.1:5173/` 点击「击鼓出战」后成功加载 `./audio/manifest.json`（HTTP `200 OK`）、累计 `50/50` 网络请求全部成功、`0` HUD `ConsoleErrors`，各键鼠与暂停/静音 UI 状态正常切换（因 `webview_browser` 不支持 `page.evaluate`，`window.__SARHU_DEMO__.getAudioStatus()` 运行时字段及实际扬声器混音听感留待桌面 Chrome 核验）。
- **历史阶段与早先压测记录**：
  - ADR-029 无头仿真基准：`0.5x`（1,202 人）均步 `5.568 ms`、`1.0x`（2,400 人）均步 `9.941 ms`，两档均 `deepWaterViolations = 0`、`nanCount = 0`、浅滩深仅 `0.234–0.244m`；撤退 90s 顺利撤出 `135` 人；沙盒 WebView 实测 `千人1200` 待机/定格 `55–60 FPS`、混战 `23–27 FPS`（60 FPS 仍作设计目标而非沙盒实测定论）。
  - [第 0–1 阶段验收报告](../../docs/qa/阶段0与阶段1验收报告-2026-11-23.md) · [第 2 阶段验收报告](../../docs/qa/阶段2验收报告-2026-11-23.md)。
