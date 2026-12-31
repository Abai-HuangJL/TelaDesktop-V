# Tela Desktop 0.20.1 — 音色克隆与音频工作台

**发布日期**：2026-12-30

**安装包**：`TelaDesktop-Setup-0.20.1.exe`

## 新功能

### 1. 音色克隆：按模型家族切换情感 / 风格控制面板

音色克隆页按所选 TTS 模型的家族显示对应控制项，其余控件隐藏，不再把不支持的参数发给引擎：

- **IndexTTS2**：脚本情绪 / 情感描述 / 八维向量、情感强度、语速、随机情绪。
- **CosyVoice3**：自然语言指令（`instruct`，自动补 `<|endofprompt|>` 并切 `template_name=instruct`）；
  目标文本可一键插入官方白名单标签 —— 成对标签强调 `<strong>…</strong>`、笑声
  `<laughter>…</laughter>`，行内标签 `[breath]`、`[quick_breath]`、`[sigh]`。
- **VoxCPM2**：风格前缀（作为括号前缀拼到朗读文本开头）。

后端同步补齐家族能力位（`supportsEmoText` / `supportsEmoVector` / `supportsEmoAlpha` /
`supportsRandom` / `supportsDurationFactor` / `supportsEmotion` / `supportsInstruct` /
`supportsStylePrefix`），并按模型 `options.request` 白名单下发对应 CLI 参数。
校验：`emoText` 与 `emoVector` 互斥（`AUDIO_EMO_SOURCE_CONFLICT`）；八维向量各维度之和
≤ 1.0，全 0 视为未设置；`emoAlpha=1.0` / `durationFactor=1.0` 这两个引擎默认值不额外下发。
未声明请求选项的旧模型返回 `legacyModel` 标记，页面提示能力位为兼容假设。

### 2. 音色克隆：CosyVoice3 参考内容必填

CosyVoice3 零样本克隆必须用参考音频的文字对齐，**始终要求填写「参考内容」**，无论权重头
是否标注 `required`；未填（或只有空白）时入队前返回
`400 AUDIO_REFERENCE_TEXT_REQUIRED`。F5-TTS 等把 `reference_text` 标为 `required` 的
模型同样必填，其余模型仍可选填。

### 3. 音频 / 视频输入内嵌预览与裁剪

- **内嵌预览**：语音识别的「音频 / 视频文件」与音色克隆的「参考音色」槽位选中文件后显示
  原生播放器（音频 / 视频按扩展名判断，无法播放时给出降级提示）。
- **音频波形裁剪**：弹窗内 Canvas 绘制波形，拖动手柄选区间，可试听，确认后由 FFmpeg 切成
  16 kHz 单声道 WAV。
- **视频时间轴裁剪**：内嵌 `<video>` 预览 + 时间轴选区，确认后由 FFmpeg 按 `[start, end)`
  重编码为 H.264 + AAC 的 MP4（`yuv420p`、`+faststart`，奇数宽高先向下取偶，源无音轨则
  输出也无音轨）。
- 新端点 `POST /api/audio/trim`（按扩展名分流出 MP4 / WAV），产物写到数据根
  `audio/trim/clip-*.{wav,mp4}` 并自动回填输入槽位。裁剪不是任务，不进入队列。
- `/api/fs/probe` 探测到存在的媒体文件后会把路径加入预览白名单，**手动输入**的路径
  （不走原生选择框）也能内嵌预览。

### 4. 音色克隆：「校验详情」入口

校验不通过（依赖 / 模型缺失、未选参考音色、CosyVoice3 缺参考内容、文本或参数超限、
`tela serve` 运行中等）时，「开始克隆」按钮旁出现「校验详情」入口，弹窗展示与工作台
相同的校验结果（阻断项、提示、定位字段与跳转路由）；校验通过后入口收起。

### 5. 裁剪按钮位置调整

语音识别页的「裁剪音频 / 裁剪视频」与音色克隆页的「裁剪音频」按钮统一移到路径输入行的
「打开」与「复制」之间。

## 升级说明

- 本次未引入新的引擎或模型依赖，仍使用 tela 0.6.1、audio.cpp 与 FFmpeg；升级后无需重下模型。
- 已在 0.19.0 及更早版本的用户需手动安装一次 `TelaDesktop-Setup-0.19.1.exe` 或更新版本
  （0.19.1 修复了自动更新助手无法启动的问题）；从 0.19.1+ 可在应用内自动更新。

## 验证

- `python -m pytest -q`：**1626 passed**。
- `pnpm exec tsc --noEmit`：0 error；`pnpm build` 通过。
- `build.ps1 -Version 0.20.1` 完整流水线通过（前端 → PyInstaller → 冒烟 → NSIS）；
  `python -m app.main --smoke-test` 的 `/api/health` 为 `version 0.20.1`。
- 真实 ffmpeg 验证裁剪：音频 0.4–2.8 s → 2.4 s；视频 2–5 s → 3.0 s（带音轨 / 无音轨均
  正常，奇数宽高 321×181 源可裁出 320×180 的 MP4）。

## 产物

| 文件 | 大小 | SHA256 |
| --- | --- | --- |
| `dist\TelaDesktop-Setup-0.20.1.exe` | 24,175,500 B | `AB5CC93D36C48B9F402952555A12C9440B926B239C4B1E27D139CEAC4BECCE77` |

安装包同时同步到 `F:\TelaStudio-发布\TelaDesktop-Setup-0.20.1.exe`（SHA256 相同）。安装包
未内置 tela 引擎，首次启动可在应用内下载。

## 已知限制

- 视频裁剪采用重编码以保证帧级精确，速度慢于流复制；源文件无音轨时产物也不含音频流
  （跟随源文件）。
- 裁剪产物（`audio/trim/`）只增不减，没有自动清理，可自行清理。
- 音色克隆的「参考音色」后端仍仅接受音频文件，视频裁剪入口只在语音识别页。
- 裁剪时间轴手柄的可见条较窄，命中区在时间轴内按邻近手柄判定。
- 未在 WebView2 中做界面目视验收（拖动手柄、试听、`<video>` 控件等仅代码审读）。
