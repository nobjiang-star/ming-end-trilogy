# 标准 `.glb` 3D 精细模型热替换槽位说明

本目录用于放置后续经 **图生 3D（Tripo3D / Meshy / 混元 3D 等）** 或 **Blender 雕塑与骨骼绑定** 导出的精细 `.glb` 模型资产。

`src/assets/glbRegistry.ts` 会在应用启动时静默检测以下路径；文件存在时自动替换对应兵种渲染模型并归一化至 ~1.78m 身高、脚底贴地，文件不存在时自动使用高分段程序化 PBR 雕塑模型（不报红错）：

- `ming_spearman.glb` — 明军长兵近战（无盾、窄尖长枪）
- `ming_matchlock.glb` — 明军少量火器（鸟铳火绳机）
- `laterjin_archer.glb` — 后金弓箭兼近战甲兵（盔帽遮发、反曲弓与腰刀）
