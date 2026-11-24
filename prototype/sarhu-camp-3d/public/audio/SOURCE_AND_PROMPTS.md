# 萨尔浒战场音乐产出与提示词留痕（Gemini Web Offload · ADR-031）

- **生成日期**：2026-11-24（Asia/Shanghai，UTC+8）
- **状态标签**：`待审 / Demo 试听`（当前仓库未入库外部音频二进制，运行期默认启用程序化寒谷底层乐章 `procedural` 模式）
- **生成会话链接**：`https://gemini.google.com/app/8002eb7f3362754e`
- **实测网页端交互设置**：
  - 实测在 `Gemini · Neon` 模式下音乐工具生成长期卡顿无响应；切换至页面模式选择器 `Gemini · 自动`，通过输入框 `+（上传和工具）` -> `制作音乐`（激活标签 `音乐`）后，两首器乐音轨均生成完成。
  - 注：网页界面未单独标示音频后端模型版本号，故本文不将对话模式名标注为底层音频生成模型。
- **隐私与合规边界**：本文件严格不记录个人邮箱、登录会话、Cookie 或包含账号界面的截图；当前仅作网页 Demo 试听探索，**不得视为已清权的商业发行配乐**；未来若进入 Steam 商业版本，须按平台 AI 生成内容披露规范重审或替换为独立清权音源。

---

## 生成曲目清单与原样提示词（Verbatim Prompts）

| 曲目槽位（`manifest.json`） | Gemini 生成显示名 / 时长 / 体积 | 对应战斗阶段 | 本地回收状态 |
| --- | --- | --- | --- |
| `music.vanguard`（推荐文件名：`sarhu_theme_vanguard.mp3`） | `Winter_at_the_Pass.mp3` · `2:36` · `3.8 MB` | 第 1–3 阶段（渡河列阵、仰攻吉林崖） | 待人工转存（当前为 `null`，走程序化底乐兜底） |
| `music.siege`（推荐文件名：`sarhu_theme_night_siege.mp3`） | `Beneath_the_Cold_Ramparts.mp3` · `2:30` · `3.6 MB` | 第 4–5 阶段（狂风起沙、明兵举火与六旗合围） | 待人工转存（当前为 `null`，走程序化底乐兜底） |

### Track 1：`music.vanguard`（`Winter_at_the_Pass.mp3`）

```text
Cinematic early-spring cold Liaodong mountain battlefield instrumental bed, solemn deep Chinese oxhide war drums (da-gu), restrained dark low bowed strings and distant cold mountain wind, steady tense marching atmosphere, historical 1619 Ming dynasty feel, seamless loopable mood, NO vocals, NO modern synth, NO electric guitar.
```

### Track 2：`music.siege`（`Beneath_the_Cold_Ramparts.mp3`）

```text
Desperate late-Ming nighttime siege and sandstorm cinematic instrumental music, urgent heavy war drum cadence, dark brooding low bronze war horns, howling icy gale atmosphere, tragic heroic battle intensity, loopable tension bed, NO vocals, NO EDM or modern synth.
```

---

## 回收说明与手动热加载步骤

1. **自动化下载受限说明**：内嵌 `webview_browser` 子代理在点击 `下载音乐作品` -> `纯音频 · MP3 音轨` 时连续两次触发 `DOWNLOAD_NEEDS_PERMISSION` 并经用户放行，但宿主运行环境未在后续步骤写入 `browser_sandbox/downloads/` 或 `~/Downloads/`，亦未输出 `downloads_completed` 路径。遵循不伪造、不脑补下载产物原则，仓库内保留 [`manifest.json`](./manifest.json) 默认 `null` 配置，由 [`soundEngine.ts`](../../src/audio/soundEngine.ts) 提供零缺口程序化底乐与五层实时声景。
2. **一分钟手动接入真实 Gemini 音轨**：
   - 在常用浏览器中打开上方原会话 `https://gemini.google.com/app/8002eb7f3362754e`；
   - 悬停第 1 首曲卡，点击 `下载音乐作品` -> `纯音频 · MP3 音轨`，保存为 `prototype/sarhu-camp-3d/public/audio/sarhu_theme_vanguard.mp3`；
   - 悬停第 2 首曲卡，点击 `下载音乐作品` -> `纯音频 · MP3 音轨`，保存为 `prototype/sarhu-camp-3d/public/audio/sarhu_theme_night_siege.mp3`；
   - 将 [`manifest.json`](./manifest.json) 改为：

```json
{
  "music": {
    "vanguard": "sarhu_theme_vanguard.mp3",
    "siege": "sarhu_theme_night_siege.mp3"
  },
  "sfx": {}
}
```

   - 无需重新编译或修改 TypeScript 代码，刷新页面并点击「击鼓出战」即可自动热加载并于第 4 阶段实现 3.5 秒平滑交织淡入切曲。
