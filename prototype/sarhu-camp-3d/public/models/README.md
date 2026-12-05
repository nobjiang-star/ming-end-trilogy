# 官方 9 槽位兵模与战场 LOD1 GLB 接入规范

本目录用于放置按唯一官方美术管线（**Hunyuan3D-2.1 / TRELLIS.2 + Blender + MPFB2 + Mixamo + glTF-Transform**）产出的标准 glTF 2.0 二进制模型文件（`.glb`，文件头魔数为 `glTF`：`67 6c 54 46`）。

> 当前目录下未放入任何占位或假 `.glb` 文件；空目录下网页自动静默回退至程序化网格，`.glb` 网络请求数为 **0**。

---

## 一、9 个官方核心槽位与 `UnitType` 映射（GDD v1.3）

| 官方槽位前缀 | 对应战场 `UnitType` | 角色说明 |
| :--- | :--- | :--- |
| `ming_qianzong` | `null`（仅特写/主将，不入常规步骑合批） | 指挥官/千总特写与认旗主将（主要用于 LOD0 近检视/点将台） |
| `ming_shield` | `ming_shield_guard` | 明军藤牌/圆牌刀盾手 |
| `ming_spear` | `ming_spearman` | 明军长枪手 |
| `ming_matchlock` | `ming_matchlock` | 明军火绳鸟铳手 |
| `laterjin_bayara` | `laterjin_heavy_melee` | 后金重甲巴牙喇先锋 |
| `laterjin_bow_infantry` | `laterjin_archer` | 后金八旗步弓甲兵 |
| `ming_liaodong_cavalry_rider` | 与 `horse_unarmored` 合并 → `ming_cavalry` | 明军辽东游骑骑手 |
| `laterjin_cavalry_rider` | 与 `horse_unarmored` 合并 → `laterjin_cavalry` | 后金八旗游骑骑手 |
| `horse_unarmored` | 通用坐骑（服务双方骑兵合批） | 通用无铠战马（**严禁任何马铠**） |

- `ming_archer` 与 `ming_wagon_artillery` 无官方人物槽位，继续保持程序化几何回退；演武校场专用炮车教具不会进入 `sarhu` 第一关。

---

## 二、LOD0 / LOD1 文件命名与严格隔离约定

严禁将 LOD0 模型混入战场 LOD1 `InstancedMesh` 合批：

1. **LOD0（特写 / HUD 近检视 / 点将台）**
   - 精确文件名：`public/models/{slot}.glb`
   - 三角面预算：`1,500 – 2,200 tris`
   - 归一化规则：人形槽位自动归一化至高度 `~1.78 m` 且脚底贴地 `y = 0`；**通用战马 `horse_unarmored` 不按 `1.78 m` 人身高缩放**（仅脚底贴地）。
   - 用途边界：`unitModelInspection.ts` 仅枚举存在的 `{slot}.glb`，空目录时不渲染按钮也不发起请求。

2. **LOD1（校场与第一关战场大军团实例化合批）**
   - 精确文件名：`public/models/{slot}_lod1.glb`
   - 三角面硬预算（超预算一律拒绝并回退程序化 LOD1）：
     - 步兵单槽位：**`< 700 tris`**（`>= 700` 拒绝）
     - 骑兵合并后（`骑手_lod1.glb` + `horse_unarmored_lod1.glb`）：**`< 1,000 tris`**（`>= 1000` 拒绝）
   - 隔离与回退规则：
     - 战场合批（`InstancedArmyRenderer.applyOfficialLod1Meshes`）只加载 `*_lod1.glb`。若某兵种只有 LOD0（`{slot}.glb`）而无合法 `{slot}_lod1.glb`，必须回退至程序化 LOD1 几何与共享材质，绝不拿 LOD0 实例化。
     - 替换时为该兵种创建独立带贴图材质（保留 UV 与 `map`），不会把单兵种贴图污染到其它兵种。
     - 近距 VAT 批次目前继续使用仓库现有程序化骨骼烘焙管线（`createSoldierRig` + `bakeVatUnitMesh`），待后续 Mixamo 蒙皮/动画资产到位后再另行接入。

---

## 三、骑兵合并规则

- `ming_cavalry` 需要同时存在 `ming_liaodong_cavalry_rider_lod1.glb` 与 `horse_unarmored_lod1.glb`；
- `laterjin_cavalry` 需要同时存在 `laterjin_cavalry_rider_lod1.glb` 与 `horse_unarmored_lod1.glb`；
- 缺任一件即整体回退程序化骑兵 LOD1。两者齐全时，注册表会在加载期将骑手与战马合并为单份 `BufferGeometry`（保留各自 UV 与贴图分组），统一对齐至战场骑兵尺度（`~2.45 m`、`y = 0` 贴地）并做 `< 1,000 tris` 门禁校验，随后交给对应兵种的 `InstancedMesh`。

---

## 四、放入模型后的检查流程

1. 将合法 `.glb` 放入 `prototype/sarhu-camp-3d/public/models/`（注意不要提交任何测试用假模型）。
2. 在 `prototype/sarhu-camp-3d/` 下依次运行：
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
3. 启动预览验证：仅放入 `{slot}.glb` 时仅启用近检视；放入 `{slot}_lod1.glb` 且通过面数门禁时，校场与第一关中远景大军团会切换为对应贴图兵模。
