# 第三方与外部生成资源登记表（Third-Party & Offloaded Assets）

当前阶段：全部几何、纹理、程序化阴天雪野 IBL 与战场音效均为仓库内自研程序化生成，**尚无第三方或外部音频/贴图二进制文件正式入库**。

后续若引入 CC0 许可的外部资源（如 Poly Haven HDRI 天空贴图、ambientCG 地表 PBR 贴图等），或用户按需落盘的外部试听配乐（如 Gemini 音乐轨道），须在本表逐项登记，确保来源、作者、协议与生成上下文可追溯：

| 本地路径 | 资源说明 | 原作者 / 生成来源 | 来源链接 | 许可 / 合规口径 | 入库日期 |
| --- | --- | --- | --- | --- | --- |
| `public/hdri/kloofendal_overcast_puresky_1k.hdr` | 1K 阴云天空 Radiance HDR 环境光照图（官方主线第一关 `sarhu` IBL 与天空盒） | Poly Haven（`kloofendal_overcast_puresky`） | https://polyhaven.com/a/kloofendal_overcast_puresky | CC0 1.0 | 2026-12-05 |
| `public/audio/*.mp3`（预留热加载槽位） | 1619 萨尔浒战阵低沉配乐（Vanguard / Night Siege 双轨） | Gemini 网页端音乐工具生成，详录于 [SOURCE_AND_PROMPTS.md](./audio/SOURCE_AND_PROMPTS.md) | 见 `SOURCE_AND_PROMPTS.md` | 待审 / Demo 试听（商业发行须单列 AI 披露与清权核查） | 待用户手动转存 |
