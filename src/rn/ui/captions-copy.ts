import type {SpeechMode} from "../native/GatenCaptions";

export const STANDARD_SPEECH_NAME = "Standard";

export const ENHANCED_SPEECH_NAME = "Enhanced";

export const STANDARD_SPEECH_SUMMARY = "Built-in system recognizer, nothing to download";

export const ENHANCED_SPEECH_SUMMARY =
  "On-device Japanese model (ReazonSpeech), about 155 MB via Google Play. Recommended for videos and background music";

export const ENHANCED_SPEECH_READY = "Ready to use.";

export const ENHANCED_SPEECH_FALLBACK_NOTE = "Until it's ready, Standard recognizes speech.";

export const ENHANCED_SPEECH_UNAVAILABLE =
  "Enhanced speech can only be downloaded from Google Play. Standard stays available.";

export const SPEECH_HELP_PARAGRAPHS = [
  "Live captions listen to the audio playing on your phone and show Japanese subtitles in a floating box over any app.",
  "Standard uses the speech recognizer built into your phone. Enhanced is an optional on-device Japanese model that downloads only when you confirm, then works offline. It is recommended for videos and background music.",
  "Device audio captures what apps play, like Firefox or YouTube. Some apps block that; use Microphone as a fallback so the phone listens to its own speaker.",
];

export const SAMPLE_CAPTIONS: string[][] = [
  ["今日はいい天気ですね。"],
  ["どこに行くの？", "ちょっとコンビニまで。"],
  ["このラーメン、本当においしいですね。また来ましょう。"],
  ["すみません、駅はどこですか？", "まっすぐ行って、右に曲がってください。", "ありがとうございます。"],
];

export const SIMULATED_LINES: string[] = [
  "昨日の夜、友達と一緒に映画を見に行きました。",
  "とても面白くて、最後まで目が離せませんでした。",
  "また来週も行きたいと思っています。",
  "お勧めの映画があったら教えてください。",
  "それでは、今日はここまでにしましょう。",
];

export function speechModeName(mode: SpeechMode): string {
  return mode === "enhanced" ? ENHANCED_SPEECH_NAME : STANDARD_SPEECH_NAME;
}

export function speechModeSummary(mode: SpeechMode): string {
  return mode === "enhanced" ? ENHANCED_SPEECH_SUMMARY : STANDARD_SPEECH_SUMMARY;
}

export function speechReadyLine(
  mode: SpeechMode,
  installed: boolean,
  downloading: boolean,
): string | null {
  if (mode !== "enhanced" || !installed || downloading) return null;
  return ENHANCED_SPEECH_READY;
}

export function sessionStateLabel(state: string): string {
  switch (state) {
    case "listening":
      return "Listening";
    case "starting":
      return "Starting";
    case "paused":
      return "Paused";
    case "error":
      return "Error";
    default:
      return "Off";
  }
}

export function formatMegabytes(bytes: number): string {
  if (bytes <= 0) return "";
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export const STANDARD_SPEECH_SHORT = "Built in";

export const ENHANCED_SPEECH_PLAY_ONLY = "Available from Google Play";

export const DEVICE_AUDIO_CONSENT_NOTE = "Android asks to allow screen capture each time captions start.";

export function enhancedSpeechShort(installed: boolean, bytes: number): string {
  if (installed) return "More accurate · Downloaded";
  const size = formatMegabytes(bytes);
  return size === "" ? "More accurate" : `More accurate · ${size}`;
}

export function captionSampleLines(sampleIndex: number, maxLines: number): string[] {
  const pool = [...SIMULATED_LINES, ...SAMPLE_CAPTIONS.flat()];
  const count = Math.max(1, maxLines);
  return Array.from({length: count}, (_, offset) => pool[(sampleIndex + offset) % pool.length]);
}
