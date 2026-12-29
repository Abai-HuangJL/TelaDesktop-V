import { useMutation } from "@tanstack/react-query";
import { AudioWaveform, ListChecks, Play, Scissors, Sparkles, UserRound, Heart } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAudioStatus, useJob } from "../lib/queries";
import { basename } from "../lib/format";
import type { AudioModelStatus, SpecIssue } from "../lib/types";
import { PathPicker } from "../components/PathPicker";
import { MediaFilePreview } from "../components/audio/MediaFilePreview";
import { AudioTrimDialog } from "../components/audio/AudioTrimDialog";
import { AudioJobPanel } from "../components/audio/AudioJobPanel";
import { AudioStatusCard } from "../components/audio/AudioStatusCard";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  InlineAlert,
  Input,
  Select,
  Switch,
  usePageMeta,
} from "../components/ui";
import { IssueModal } from "../components/workbench/IssueList";
import { toast } from "../stores/toasts";

const MAX_TEXT = 1000;
const MAX_REFERENCE_TEXT = 1000;
const MAX_EMO_TEXT = 200;
const MAX_INSTRUCT_TEXT = 200;
const MAX_STYLE_PREFIX = 100;
const MAX_EMO_VECTOR_SUM = 1;
const DEFAULT_TTS_MODEL = "IndexTTS2.5-GGUF";
const FALLBACK_LANGUAGES = ["zh", "en", "ja", "es", "ar"];

/** Eight emotion dimensions in the order IndexTTS2 expects the vector. */
const EMO_DIMENSIONS: { key: string; label: string }[] = [
  { key: "happy", label: "快乐" },
  { key: "angry", label: "愤怒" },
  { key: "sad", label: "悲伤" },
  { key: "afraid", label: "恐惧" },
  { key: "disgusted", label: "厌恶" },
  { key: "melancholic", label: "忧郁" },
  { key: "surprised", label: "惊讶" },
  { key: "calm", label: "平静" },
];

type EmoMode = "script" | "text" | "vector";
const EMO_VECTOR_DEFAULT = EMO_DIMENSIONS.map(() => 0);

/**
 * Paired fine-grained tags the CosyVoice3 tokenizer registers as special
 * tokens; insert into the target text around a spoken phrase.
 */
const PAIRED_TAG_OPTIONS: { key: string; label: string; open: string; close: string }[] = [
  { key: "strong", label: "强调", open: "<strong>", close: "</strong>" },
  { key: "laughter", label: "笑声（成对）", open: "<laughter>", close: "</laughter>" },
];

/**
 * Inline nonverbal tags registered by the CosyVoice3 tokenizer; inserted at
 * the caret in the target text.
 */
const INLINE_TAG_OPTIONS: { key: string; label: string; snippet: string }[] = [
  { key: "breath", label: "呼吸", snippet: "[breath]" },
  { key: "quick-breath", label: "急促喘息", snippet: "[quick_breath]" },
  { key: "laughter", label: "笑声", snippet: "[laughter]" },
  { key: "sigh", label: "叹息", snippet: "[sigh]" },
];

const LANGUAGE_LABELS: Record<string, string> = {
  auto: "自动判断",
  zh: "中文",
  en: "English",
  yue: "粤语",
  ja: "日本語",
  ko: "한국어",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
  it: "Italiano",
  pt: "Português",
  ru: "Русский",
  ar: "العربية",
};

function modelLabel(model: AudioModelStatus): string {
  const title = model.displayName || model.directory;
  const directory = title !== model.directory ? `（${model.directory}）` : "";
  const family = model.family ? ` · ${model.family}` : "";
  return `${title}${directory}${family}`;
}

/** `#/audio/clone` — read target text in the timbre of a reference recording. */
export function AudioClonePage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("音色克隆", "用参考音色朗读目标文本，输出 WAV");
  const statusQuery = useAudioStatus();
  const status = statusQuery.data;
  const [referencePath, setReferencePath] = useState("");
  const [trimOpen, setTrimOpen] = useState(false);
  const [referenceText, setReferenceText] = useState("");
  const [referenceTextAuto, setReferenceTextAuto] = useState(false);
  const [extractJobId, setExtractJobId] = useState<string | null>(null);
  const extractHandled = useRef<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [language, setLanguage] = useState("auto");
  const [seed, setSeed] = useState("");
  const [model, setModel] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);

  // Emotion control (IndexTTS2). The three sources are mutually exclusive;
  // whichever is non-empty is sent. Controls follow the model's spec capability.
  const [emoMode, setEmoMode] = useState<EmoMode>("script");
  const [emoText, setEmoText] = useState("");
  const [emoVector, setEmoVector] = useState<number[]>(EMO_VECTOR_DEFAULT);
  const [emoAlpha, setEmoAlpha] = useState<number | null>(1);
  const [useRandom, setUseRandom] = useState(false);
  const [durationFactor, setDurationFactor] = useState<number | null>(1);
  // VoxCPM2 style prefix.
  const [stylePrefix, setStylePrefix] = useState("");
  // CosyVoice3 natural-language instruction (template_name=instruct).
  const [instruct, setInstruct] = useState("");

  const clones = status?.models.clones ?? [];
  const selectedModel =
    clones.find((item) => item.directory === model) ?? status?.models.clone;
  const requiresReferenceText = selectedModel?.requiresReferenceText ?? false;
  // ``null`` means an older checkpoint did not describe its request options.
  const modelUsesReferenceText = selectedModel
    ? (selectedModel.requestOptions?.includes("reference_text") ?? null)
    : null;
  const supportsLanguage = selectedModel?.supportsLanguage ?? true;
  const supportsSeed = selectedModel?.supportsSeed ?? true;
  const supportsEmotion = selectedModel?.supportsEmotion ?? false;
  const supportsEmoText = selectedModel?.supportsEmoText ?? false;
  const supportsEmoVector = selectedModel?.supportsEmoVector ?? false;
  const supportsEmoAlpha = selectedModel?.supportsEmoAlpha ?? false;
  const supportsRandom = selectedModel?.supportsRandom ?? false;
  const supportsDurationFactor = selectedModel?.supportsDurationFactor ?? false;
  const supportsInstruct = selectedModel?.supportsInstruct ?? false;
  const supportsStylePrefix = selectedModel?.supportsStylePrefix ?? false;
  const legacyModel = selectedModel?.legacyModel ?? false;
  const languageCodes = selectedModel?.languages.length ? selectedModel.languages : FALLBACK_LANGUAGES;
  const languages = supportsLanguage
    ? [
        { value: "auto", label: LANGUAGE_LABELS.auto },
        ...languageCodes
          .filter((code) => code !== "auto")
          .map((code) => ({ value: code, label: LANGUAGE_LABELS[code] ?? code })),
      ]
    : [{ value: "auto", label: "自动判断（模型自行识别）" }];

  // A model can disappear (folder removed, rescan) or first appear after the
  // page opens; keep the selection valid and prefer the original IndexTTS2.5
  // checkpoint when several TTS models are installed.
  useEffect(() => {
    if (!status) return;
    const available = status.models.clones;
    if (!available.length) {
      setModel("");
      return;
    }
    setModel((current) => {
      if (available.some((item) => item.directory === current)) return current;
      const preferred =
        available.find((item) => item.directory === DEFAULT_TTS_MODEL) ?? available[0];
      return preferred.directory;
    });
  }, [status]);

  // Switching to a model with a narrower language set must not send a
  // language the new model does not advertise.  CosyVoice3, for example,
  // detects the language itself and rejects a `--language` request option.
  useEffect(() => {
    const allowed = new Set(supportsLanguage ? ["auto", ...languageCodes] : ["auto"]);
    if (!allowed.has(language)) setLanguage("auto");
  }, [languageCodes, language, supportsLanguage]);

  // Drop an emotion mode the newly selected model does not advertise.
  useEffect(() => {
    if (emoMode === "text" && !supportsEmoText) setEmoMode("script");
    if (emoMode === "vector" && !supportsEmoVector) setEmoMode("script");
  }, [supportsEmoText, supportsEmoVector, emoMode]);

  // The style prefix is simply not sent when the selected model does not take
  // it (see submit); the typed text survives a model switch so coming back to
  // VoxCPM2 restores it.

  const depOk = status?.dependency.state === "ok";
  const asrOk = Boolean(status?.models.asr.installed);
  const cloneOk = Boolean(selectedModel?.installed);
  const charCount = Array.from(text).length;
  const overLimit = charCount > MAX_TEXT;
  const referenceChars = Array.from(referenceText).length;
  const referenceOverLimit = referenceChars > MAX_REFERENCE_TEXT;
  const referenceTextOk = !requiresReferenceText || referenceText.trim().length > 0;
  const serveBlocked = Boolean(status?.serveRunning);

  const emoTextChars = Array.from(emoText).length;
  const emoTextOverLimit = emoTextChars > MAX_EMO_TEXT;
  const instructChars = Array.from(instruct).length;
  const instructOverLimit = instructChars > MAX_INSTRUCT_TEXT;
  const stylePrefixChars = Array.from(stylePrefix).length;
  const stylePrefixOverLimit = stylePrefixChars > MAX_STYLE_PREFIX;

  // CosyVoice3 quick presets: dialect is single-choice, style tags are toggleable.
  // Nonverbal tags go into the target text at the caret.
  const insertInlineTag = (snippet: string) => {
    const el = textRef.current;
    if (!el) {
      setText((prev) => prev + snippet);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    setText(text.slice(0, start) + snippet + text.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };
  const insertPairedTag = (open: string, close: string) => {
    const el = textRef.current;
    const placeholder = "…";
    if (!el) {
      setText((prev) => prev + open + placeholder + close);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const snippet = open + placeholder + close;
    setText(text.slice(0, start) + snippet + text.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      const innerStart = start + open.length;
      el.setSelectionRange(innerStart, innerStart + placeholder.length);
    });
  };

  // Emotion payload: modes are mutually exclusive, so only the active source
  // is emitted.  An untouched vector (all zeros) is treated as "not set" and
  // omitted, and the sum is capped like the backend validation does.
  const emoTextValue = emoMode === "text" ? emoText.trim() : "";
  const emoVectorRounded =
    emoMode === "vector" ? emoVector.map((value) => Number(value.toFixed(2))) : null;
  const emoVectorValue =
    emoVectorRounded && emoVectorRounded.some((value) => value > 0) ? emoVectorRounded : null;
  const emoVectorSum = emoVectorValue ? emoVectorValue.reduce((sum, value) => sum + value, 0) : 0;
  const emoVectorOverSum = emoVectorSum > MAX_EMO_VECTOR_SUM;
  const emoAlphaValue =
    supportsEmoAlpha && emoAlpha != null
      ? Math.min(1, Math.max(0, emoAlpha))
      : null;
  const durationFactorValue =
    supportsDurationFactor && durationFactor != null
      ? Math.min(2, Math.max(0.5, durationFactor))
      : null;

  const emotionOk = !emoTextOverLimit && !emoVectorOverSum && !instructOverLimit;
  // Same shape as the workbench validator so the shared IssueModal can list
  // every reason the "开始克隆" button is disabled.  ruleId is omitted: these
  // are page-local checks, not backend V-rules.
  const issues: SpecIssue[] = [];
  if (!depOk) {
    issues.push({
      code: "AUDIO_DEP_MISSING",
      level: "block",
      message: "audio.cpp 未安装或不可用",
      hint: "到「设置 → 依赖」安装 audio.cpp，或指定本地 audio.cpp 目录",
      fix: { kind: "openSettings", label: "打开依赖设置", route: "#/settings/tools" },
    });
  }
  if (!cloneOk) {
    issues.push({
      code: "AUDIO_MODEL_MISSING",
      level: "block",
      message: selectedModel ? `缺少音频模型：${selectedModel.displayName || selectedModel.directory}` : "未检测到音色克隆模型",
      hint: `请把 TTS 模型目录放到 ${status?.models.ttsRoot || "audio_models/tts"}（每个模型一个子目录，内含 GGUF 权重）`,
      fix: { kind: "openSettings", label: "打开依赖设置", route: "#/settings/tools" },
    });
  }
  if (!referencePath.trim()) {
    issues.push({
      code: "AUDIO_REFERENCE_MISSING",
      level: "block",
      field: "audio.reference",
      message: "没有选择参考音色",
      hint: "上传 5–15 秒、单人、无背景音乐的参考音频",
    });
  }
  if (!referenceTextOk) {
    issues.push({
      code: "AUDIO_REFERENCE_TEXT_REQUIRED",
      level: "block",
      field: "audio.referenceText",
      message: "当前模型必须填写参考内容",
      hint: "填写参考音频里说的文字；可点击「提取音频内容」用 ASR 自动识别后核对",
    });
  }
  if (referenceOverLimit) {
    issues.push({
      code: "AUDIO_REFERENCE_TEXT_TOO_LONG",
      level: "block",
      field: "audio.referenceText",
      message: `参考内容不能超过 ${MAX_REFERENCE_TEXT} 字`,
      hint: `当前 ${referenceChars} 字`,
    });
  }
  if (!text.trim()) {
    issues.push({
      code: "AUDIO_TEXT_EMPTY",
      level: "block",
      field: "audio.text",
      message: "目标文本不能为空",
      hint: "输入要让参考音色朗读的文本",
    });
  }
  if (overLimit) {
    issues.push({
      code: "AUDIO_TEXT_TOO_LONG",
      level: "block",
      field: "audio.text",
      message: `目标文本不能超过 ${MAX_TEXT} 字`,
      hint: `当前 ${charCount} 字`,
    });
  }
  if (emoTextOverLimit) {
    issues.push({
      code: "AUDIO_EMO_TEXT_TOO_LONG",
      level: "block",
      field: "audio.emoText",
      message: `情感描述不能超过 ${MAX_EMO_TEXT} 字`,
      hint: `当前 ${emoTextChars} 字`,
    });
  }
  if (emoVectorOverSum) {
    issues.push({
      code: "AUDIO_EMO_VECTOR_SUM",
      level: "block",
      field: "audio.emoVector",
      message: `情感向量各维度之和不能超过 ${MAX_EMO_VECTOR_SUM}`,
      hint: `当前 ${emoVectorSum.toFixed(2)}`,
    });
  }
  if (instructOverLimit) {
    issues.push({
      code: "AUDIO_INSTRUCT_TOO_LONG",
      level: "block",
      field: "audio.instruct",
      message: `指令不能超过 ${MAX_INSTRUCT_TEXT} 字`,
      hint: `当前 ${instructChars} 字`,
    });
  }
  if (stylePrefixOverLimit) {
    issues.push({
      code: "AUDIO_STYLE_PREFIX_TOO_LONG",
      level: "block",
      field: "audio.stylePrefix",
      message: `风格描述不能超过 ${MAX_STYLE_PREFIX} 字`,
      hint: `当前 ${stylePrefixChars} 字`,
    });
  }
  if (serveBlocked) {
    issues.push({
      code: "AUDIO_SERVE_BUSY",
      level: "block",
      message: "tela serve 正在运行",
      hint: "音频推理与 tela serve 共用同一块 GPU；请先到「服务」页停止 serve",
      fix: { kind: "openSettings", label: "打开服务页", route: "#/serve" },
    });
  }
  const canSubmit =
    depOk &&
    cloneOk &&
    referencePath.trim().length > 0 &&
    text.trim().length > 0 &&
    referenceTextOk &&
    emotionOk &&
    !stylePrefixOverLimit &&
    !overLimit &&
    !referenceOverLimit &&
    !serveBlocked;

  const submit = useMutation({
    mutationFn: () =>
      api.audioClone({
        referencePath: referencePath.trim(),
        text,
        language,
        seed:
          !supportsSeed || seed.trim() === "" || Number.isNaN(Number(seed))
            ? null
            : Math.max(0, Math.trunc(Number(seed))),
        title: "音色克隆",
        model,
        referenceText: referenceText.trim(),
        emoText: emoTextValue,
        emoVector: emoVectorValue,
        emoAlpha: emoAlphaValue,
        useRandom: supportsRandom && useRandom,
        durationFactor: durationFactorValue,
        instruct: supportsInstruct ? instruct.trim() : "",
        stylePrefix: supportsStylePrefix ? stylePrefix.trim() : "",
      }),
    onSuccess: (result) => {
      setJobId(result.job.id);
      toast.success("音色克隆任务已入队", "长文本会自动分段，完成时间取决于文本长度");
    },
    onError: (err) => toast.error("无法开始音色克隆", err instanceof ApiError ? err.message : String(err)),
  });

  // Reference extraction reuses the normal ASR job pipeline: it is serialized
  // with renders, visible in the queue, and cancellable there.  The small
  // helper below only reads the finished transcript back into the field.
  const extract = useMutation({
    mutationFn: () =>
      api.audioAsr({
        sourcePath: referencePath.trim(),
        language: "auto",
        outputFormat: "text",
        title: `提取参考内容 · ${basename(referencePath)}`,
      }),
    onSuccess: (result) => {
      extractHandled.current = null;
      setExtractJobId(result.job.id);
    },
    onError: (err) => toast.error("无法提取参考内容", err instanceof ApiError ? err.message : String(err)),
  });

  const extractJobQuery = useJob(extractJobId);
  const extractJob = extractJobQuery.data;
  const extractStatus = extractJob?.status;
  const extractError = extractJob?.error;
  const extractBusy = extract.isPending || extractJobId !== null;
  const canExtract = Boolean(referencePath.trim()) && depOk && asrOk && !serveBlocked && !extractBusy;

  useEffect(() => {
    if (!extractJobId || !extractStatus || extractHandled.current === extractJobId) return;
    if (extractStatus === "succeeded") {
      const id = extractJobId;
      let cancelled = false;
      void (async () => {
        try {
          const response = await fetch(api.audioFileUrl(id, "transcript.txt"), {
            credentials: "same-origin",
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const value = (await response.text()).replace(/^\uFEFF/, "").trim();
          if (cancelled) return;
          // Mark only after the fetch finishes: React StrictMode runs the
          // effect twice in development, and an early mark would let the
          // cleanup cancel the only fetch while blocking its replacement.
          extractHandled.current = id;
          setReferenceText(value);
          setReferenceTextAuto(true);
          toast.success(
            "已提取参考内容",
            value ? "可手动核对或修改后再开始克隆" : "参考音频里没有识别到文字，请手动填写",
          );
        } catch (err) {
          if (!cancelled) {
            toast.error("读取参考内容失败", err instanceof Error ? err.message : String(err));
          }
        } finally {
          if (!cancelled) setExtractJobId(null);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    if (extractStatus === "failed" || extractStatus === "cancelled" || extractStatus === "interrupted") {
      extractHandled.current = extractJobId;
      if (extractStatus === "failed") {
        toast.error("提取参考内容失败", extractError?.message || extractError?.detail || "请查看队列详情");
      } else {
        toast.info("参考内容提取已中止", extractStatus === "cancelled" ? "任务已取消" : "任务被中断");
      }
      setExtractJobId(null);
    }
  }, [extractError?.detail, extractError?.message, extractJobId, extractStatus]);

  const changeReference = (next: string) => {
    if (next.trim() !== referencePath.trim()) {
      // The transcript belongs to the previous recording; drop an automatic
      // one, but keep text the user typed themselves.
      setExtractJobId(null);
      extractHandled.current = null;
      if (referenceTextAuto) {
        setReferenceText("");
        setReferenceTextAuto(false);
      }
    }
    setReferencePath(next);
  };

  const referenceHint = extractBusy
    ? "正在提取参考音频里的文字内容，完成后会自动填入。"
    : referenceTextAuto
      ? "已从当前参考音色提取，可手动核对或修改。"
      : !referencePath.trim()
        ? "选择参考音色后可一键提取其中的语音内容。"
        : !asrOk
          ? "未检测到 Qwen3-ASR 模型，无法自动提取；请手动填写参考内容。"
          : requiresReferenceText && !referenceText.trim()
            ? "当前模型必须填写参考内容，才能正确克隆音色。"
            : modelUsesReferenceText === false
              ? "当前模型不使用参考内容，可留空；内容仍会随任务保存。"
              : "参考音频里说的文字；部分模型（如 F5-TTS / Qwen3 TTS / CosyVoice3）用它提升克隆还原度。";

  return (
    <div className="page audio-page">
      <div className="dub-head">
        <div className="dub-head-title">
          <h2>
            <AudioWaveform size={18} /> 音色克隆
          </h2>
          <p className="muted small">
            上传参考音色、参考内容与目标文本（最多 {MAX_TEXT} 字），使用 audio.cpp 的 TTS 模型以参考音色朗读，输出 WAV 到输出目录的 audio/clone 下。
          </p>
        </div>
        <div className="dub-head-actions">
          {!canSubmit && (
            <Button
              variant="ghost"
              icon={<ListChecks size={14} />}
              onClick={() => setIssueOpen(true)}
              title="查看校验结果"
            >
              校验详情
            </Button>
          )}
          <Button
            variant="primary"
            icon={<Play size={14} />}
            loading={submit.isPending}
            disabled={!canSubmit || extractBusy}
            title={extractBusy ? "正在提取参考内容，完成后可开始克隆" : undefined}
            onClick={() => submit.mutate()}
          >
            开始克隆
          </Button>
        </div>
      </div>

      {serveBlocked && (
        <InlineAlert tone="warn" title="tela serve 正在运行">
          音频推理与 tela serve 共用同一块 GPU；请先到「服务」页停止 serve 再开始克隆。
        </InlineAlert>
      )}

      <div className="audio-grid">
        <div className="audio-main">
          <Card>
            <CardHeader
              title="参考音色与文本"
              subtitle="建议参考音色 5–15 秒、单人、无背景音乐"
              icon={<UserRound size={18} />}
            />
            <CardBody>
              <label className="field">
                <span className="field-label">克隆模型</span>
                <Select value={model} onChange={(event) => setModel(event.target.value)} disabled={!clones.length}>
                  {clones.map((item) => (
                    <option key={item.directory} value={item.directory}>
                      {modelLabel(item)}
                    </option>
                  ))}
                </Select>
                <span className="field-hint">
                  {selectedModel
                    ? `audio.cpp 家族：${selectedModel.family || "自动识别"}；从 ${status?.models.ttsRoot || "audio_models/tts"} 检测到 ${clones.length} 个可用模型。`
                    : `未检测到可用模型。请把 TTS 模型目录放到 ${status?.models.ttsRoot || "audio_models/tts"}（每个模型一个子目录，内含 GGUF 权重）。`}
                  {legacyModel && " 该模型未声明请求选项，以下参数按 IndexTTS2 兼容模式假设，可能被模型忽略。"}
                </span>
              </label>

              <label className="field" data-field="audio.reference">
                <span className="field-label">参考音色</span>
                <PathPicker
                  value={referencePath}
                  onChange={changeReference}
                  kind="file"
                  title="选择参考音色音频"
                  filters={[{ label: "音频", pattern: "*.wav;*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.opus" }]}
                  hint="上传后会统一转为 16 kHz 单声道 WAV 再交给 audio.cpp。"
                />
                <MediaFilePreview path={referencePath} />
                {referencePath.trim() && (
                  <div className="trim-action-row">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Scissors size={14} />}
                      onClick={() => setTrimOpen(true)}
                    >
                      裁剪音频
                    </Button>
                  </div>
                )}
              </label>

              <AudioTrimDialog
                open={trimOpen}
                sourcePath={referencePath}
                onClose={() => setTrimOpen(false)}
                onTrimmed={changeReference}
              />

              <div className="field" data-field="audio.referenceText">
                <div className="field-head">
                  <span className="field-label">参考内容</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Sparkles size={13} />}
                    loading={extractBusy}
                    disabled={!canExtract}
                    onClick={() => extract.mutate()}
                    title={!referencePath.trim() ? "先选择参考音色音频" : undefined}
                  >
                    提取音频内容
                  </Button>
                </div>
                <textarea
                  className="input textarea"
                  rows={2}
                  value={referenceText}
                  onChange={(event) => {
                    setReferenceText(event.target.value);
                    setReferenceTextAuto(false);
                  }}
                  placeholder={
                    requiresReferenceText
                      ? "当前模型必须填写参考音频里说的文字内容（最多 1000 字）"
                      : "参考音频里说的文字内容（可选，最多 1000 字）"
                  }
                />
                <span className={`field-hint ${referenceOverLimit ? "warn-text" : ""}`}>
                  {referenceHint}
                  {referenceChars > 0
                    ? ` ${referenceChars} / ${MAX_REFERENCE_TEXT} 字${referenceOverLimit ? "，已超出上限" : ""}`
                    : ""}
                </span>
              </div>

              <label className="field" data-field="audio.text">
                <span className="field-label">目标文本</span>
                <textarea
                  ref={textRef}
                  className="input textarea"
                  rows={8}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="输入要让参考音色朗读的文本（最多 1000 字）"
                />
                <span className={`field-hint ${overLimit ? "warn-text" : ""}`}>
                  {charCount} / {MAX_TEXT} 字
                  {overLimit ? "，已超出上限" : "；长文本会自动分段合成，稳定优先"}
                </span>
              </label>

              <div className="audio-form-row">
                <label className="field">
                  <span className="field-label">语言</span>
                  <Select
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                    disabled={!supportsLanguage}
                  >
                    {languages.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                  {!supportsLanguage && (
                    <span className="field-hint">当前模型不接收语言参数，由模型根据文本自行识别。</span>
                  )}
                </label>
                <label className="field">
                  <span className="field-label">随机种子（可选）</span>
                  <Input
                    value={seed}
                    onChange={(event) => setSeed(event.target.value)}
                    placeholder={supportsSeed ? "留空随机" : "当前模型不支持"}
                    inputMode="numeric"
                    disabled={!supportsSeed}
                  />
                  <span className="field-hint">
                    {supportsSeed ? "填写后便于复现；留空每次随机。" : "当前模型不接收随机种子参数。"}
                  </span>
                </label>
              </div>

              {supportsEmotion && (
                <div className="emotion-block">
                  <div className="field-head">
                    <span className="field-label">
                      <Heart size={14} /> 情感控制（可选）
                    </span>
                  </div>

                  <div className="emotion-mode-row">
                    {(
                      [
                        { value: "script", label: "脚本情绪", available: true },
                        { value: "text", label: "情感描述", available: supportsEmoText },
                        { value: "vector", label: "八维向量", available: supportsEmoVector },
                      ] as { value: EmoMode; label: string; available: boolean }[]
                    )
                      .filter((option) => option.available)
                      .map((option) => (
                        <label key={option.value} className="emotion-mode">
                          <input
                            type="radio"
                            name="emo-mode"
                            value={option.value}
                            checked={emoMode === option.value}
                            onChange={() => setEmoMode(option.value)}
                          />
                          <span>{option.label}</span>
                        </label>
                      ))}
                  </div>

                  {emoMode === "text" && (
                    <label className="field" data-field="audio.emoText">
                      <span className="field-label">情感描述</span>
                      <textarea
                        className="input textarea"
                        rows={2}
                        value={emoText}
                        onChange={(event) => setEmoText(event.target.value)}
                        placeholder="用一句话描述情绪，如“又惊又怕、激动得发抖”"
                      />
                      <span className={`field-hint ${emoTextOverLimit ? "warn-text" : ""}`}>
                        {emoTextChars} / {MAX_EMO_TEXT} 字；与朗读脚本分离，单独控制情绪。
                        {emoTextOverLimit ? "，已超出上限" : ""}
                      </span>
                    </label>
                  )}

                  {emoMode === "vector" && (
                    <div className="emotion-vector" data-field="audio.emoVector">
                      {EMO_DIMENSIONS.map((dim, index) => (
                        <div className="emotion-vector-item" key={dim.key}>
                          <div className="field-head">
                            <span className="field-label">{dim.label}</span>
                            <span className="mono small">{emoVector[index].toFixed(2)}</span>
                          </div>
                          <input
                            className="refmod-range"
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={emoVector[index]}
                            onChange={(event) =>
                              setEmoVector((prev) =>
                                prev.map((value, i) =>
                                  i === index ? Number(event.target.value) : value,
                                ),
                              )
                            }
                            aria-label={dim.label}
                          />
                        </div>
                      ))}
                      <span className={`field-hint ${emoVectorOverSum ? "warn-text" : ""}`}>
                        各维度之和 {emoVectorSum.toFixed(2)} / {MAX_EMO_VECTOR_SUM}；全 0 表示不设置向量。
                        {emoVectorOverSum ? "，已超出上限" : ""}
                      </span>
                    </div>
                  )}

                  {(supportsEmoAlpha || supportsRandom || supportsDurationFactor) && (
                    <div className="audio-form-row">
                      {supportsEmoAlpha && (
                        <label className="field">
                          <div className="field-head">
                            <span className="field-label">情感强度（emo_alpha）</span>
                            <span className="mono small">{(emoAlpha ?? 1).toFixed(2)}</span>
                          </div>
                          <input
                            className="refmod-range"
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={emoAlpha ?? 1}
                            onChange={(event) => setEmoAlpha(Number(event.target.value))}
                            aria-label="情感强度 emo_alpha"
                          />
                          <span className="field-hint">
                            0.0–1.0；配情感描述时调低更自然。
                          </span>
                        </label>
                      )}
                      {supportsDurationFactor && (
                        <label className="field">
                          <div className="field-head">
                            <span className="field-label">语速（duration_factor）</span>
                            <span className="mono small">{(durationFactor ?? 1).toFixed(2)}</span>
                          </div>
                          <input
                            className="refmod-range"
                            type="range"
                            min={0.5}
                            max={2}
                            step={0.05}
                            value={durationFactor ?? 1}
                            onChange={(event) => setDurationFactor(Number(event.target.value))}
                            aria-label="语速 duration_factor"
                          />
                          <span className="field-hint">
                            0.5–2.0；大于 1 放慢，小于 1 加快。
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {supportsRandom && (
                    <Switch
                      label="随机情绪（use_random）"
                      description="注入情绪随机性，开启后会略微降低克隆还原度。"
                      checked={useRandom}
                      onCheckedChange={setUseRandom}
                    />
                  )}
                </div>
              )}

              {supportsInstruct && (
                <div className="emotion-block">
                  <div className="field-head">
                    <span className="field-label">
                      <Sparkles size={14} /> 指令与标签（可选）
                    </span>
                  </div>
                  <label className="field" data-field="audio.instruct">
                    <span className="field-label">自然语言指令（instruct）</span>
                    <Input
                      value={instruct}
                      onChange={(event) => setInstruct(event.target.value)}
                      placeholder="如：用温柔、轻快的女声朗读"
                    />
                    <span className={`field-hint ${instructOverLimit ? "warn-text" : ""}`}>
                      填写后切换到 instruct 模板（template_name=instruct），改写目标文本的语气 / 方言；
                      留空则仅用参考音色做零样本克隆。{" "}
                      {instructChars} / {MAX_INSTRUCT_TEXT} 字{instructOverLimit ? "，已超出上限" : ""}
                    </span>
                  </label>
                  <div className="instruct-group">
                    <span className="field-label">强调 / 笑声标签（插入目标文本）</span>
                    <div className="instruct-chip-row">
                      {PAIRED_TAG_OPTIONS.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          className="instruct-chip"
                          onClick={() => insertPairedTag(option.open, option.close)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="instruct-group">
                    <span className="field-label">声音标记（插入目标文本）</span>
                    <div className="instruct-chip-row">
                      {INLINE_TAG_OPTIONS.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          className="instruct-chip"
                          onClick={() => insertInlineTag(option.snippet)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span className="field-hint">
                    正文仅支持官方标签：强调 <code>&lt;strong&gt;…&lt;/strong&gt;</code>、笑声 <code>&lt;laughter&gt;…&lt;/laughter&gt;</code>、呼吸 <code>[breath]</code>、急促喘息 <code>[quick_breath]</code>、叹息 <code>[sigh]</code>。
                  </span>
                </div>
              )}

              {supportsStylePrefix && (
                <div className="emotion-block">
                  <div className="field-head">
                    <span className="field-label">
                      <Sparkles size={14} /> 风格描述（可选）
                    </span>
                  </div>
                  <label className="field" data-field="audio.stylePrefix">
                    <span className="field-label">风格前缀</span>
                    <Input
                      value={stylePrefix}
                      onChange={(event) => setStylePrefix(event.target.value)}
                      placeholder="如：沉稳的新闻播报员，语速平稳、吐字清晰"
                    />
                    <span className={`field-hint ${stylePrefixOverLimit ? "warn-text" : ""}`}>
                      风格描述会作为括号前缀拼到朗读文本开头；无需另填语速或强度参数。
                      {" "}
                      {stylePrefixChars} / {MAX_STYLE_PREFIX} 字{stylePrefixOverLimit ? "，已超出上限" : ""}
                    </span>
                  </label>
                </div>
              )}
            </CardBody>
          </Card>

          <AudioJobPanel jobId={jobId} kind="clone" onNavigate={onNavigate} />
        </div>

        <aside className="audio-side">
          <AudioStatusCard status={status} loading={statusQuery.isLoading} models={["clone"]} onNavigate={onNavigate} />
        </aside>
      </div>

      <IssueModal
        open={issueOpen}
        onOpenChange={setIssueOpen}
        issues={issues}
        onNavigate={onNavigate}
        description="校验不通过时不能开始克隆；按提示补齐后即可提交。"
      />
    </div>
  );
}
