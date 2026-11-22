# 1619 萨尔浒山留营受攻 · 3D 可玩交战 Demo（预制作原型）

依据：[../../docs/决策记录.md](../../docs/决策记录.md) **ADR-017**（2026-11-23）。
性质：**预制作可玩验证 Demo（WebGL2 / Three.js），不是最终 Steam 发行引擎工程，也不构成约 500 人同屏性能实测结论。**

## 启动与运行

```bash
cd prototype/sarhu-camp-3d
npm install
npm run dev
```

浏览器打开：`http://127.0.0.1:5173/`

生产构建验证：

```bash
npm run build
```

## 操作指南

- **编队选择**：左键点选 / 左键拖拽框选明军编队（支持 `Shift` 多选），或直接点击左侧快捷编队卡 / 快捷键 `1`–`4`。
- **移动与战术指令**：右键点击山坡地面移动（多队自动横向错开不堆叠）；`H` 保持编队（强化正面抗冲击与士气恢复）；`Shift+S` 停止；**`R` 沿通路撤离**（【玩法改编】沿西南淡金色山脊坡道脱离；已溃散编队不听令，须脱战重整）。
- **相机与审模**：`WASD` / 方向键平移、`Q / E` 或鼠标中键拖拽旋转、滚轮缩放、点击右下舆图小地图快速跳转；点击顶部 **「审模特写视角」**（或按 `V`）近距离环绕检视 3 类兵种精细建模。
- **音效与节奏**：首次点击自动解锁 Web Audio API 空间战场音效（山风、战鼓、鸣金收兵、火绳枪齐射回声、箭雨、金铁交击）；`M` 静音，`Space` 暂停。

## 专业 Agent 分工与模块架构

| 角色 / 专职 | 负责目录 | 交付内容 |
| --- | --- | --- |
| 明史与红线顾问（`game2`） | `DESIGN_CONSTRAINTS.md`、`src/shared/dispatches.ts` | 1619 辽东断代红线、5 条分层战报（吉林崖仅战报呈现、杜松不在留营）、【玩法改编】结算文案 |
| 3D 精细建模与地形美术 | `src/assets/`（`textures.ts`、`unitModels.ts`、`glbRegistry.ts`、`terrainAndProps.ts`、`vfx.ts`） | 512/1024px 程序化 PBR 贴图、高分段分件雕塑级三步兵模型与骨骼动画、`.glb` 热插槽、160×160 山营地形与风摆枯草、白灰硝烟与羽箭 |
| RTS 战术与 AI 架构（`game3`） | `src/sim/`（`formations.ts`、`aiController.ts`、`simulation.ts`） | 零渲染依赖的编队槽位、坡地林缘移速、局部避让、士气秩序状态机、非对称交战与后金分波 AI |
| 音效与原创 UI（`game1`） | `src/audio/soundEngine.ts`、`src/ui/`（`hud.ts`、`styles.css`） | Web Audio API 空间战场音效引擎、原创明代刻本/舆图 HUD 与动态小地图 |
| 总策划师（`game0`） | `src/shared/contracts.ts`、`src/main.ts` | 共享契约与确定性地形高度函数、WebGL2 渲染光照总装、相机与实机验收 |

## 后续精细 `.glb` 资产无缝替换

将图生 3D 或 Blender 导出的精细模型放入 `public/models/`（见 [public/models/README.md](./public/models/README.md)）：
- `ming_spearman.glb`
- `ming_matchlock.glb`
- `laterjin_archer.glb`

启动时 `GlbRegistry` 自动探测加载并归一化身高贴地，无需改代码。

## 实机验收结论（2026-11-23）

- **验收状态**：**通过（预制作 3D 交战 Demo 验收）**
- **编译构建**：`tsc --noEmit && vite build` 零报错通过。
- **浏览器实机（1440×900）**：控制台与页面报错 `0`；3 类兵种近景雕塑细节清晰无马赛克（已修复首轮火绳枪手斜挎带外飘与窄屏 HUD 重叠）；120 秒仿真与实机交互验证编队框选、保持编队、火绳枪齐射白烟、箭雨交战、士气溃散拒令、沿西南通路撤离与【玩法改编】结算均正常工作。
- **已知限制**：① 人物面部与贴图目前为程序化 PBR 雕塑，近景特写精度低于专业 DCC 高模（已预留 `.glb` 热插槽）；② 当前仅验证 52 明 vs 42–66 金约百人级核心循环，未作 500 人压测，不代表正式 Steam 性能承诺；③ 正式 Steam 发行引擎仍未锁定。
