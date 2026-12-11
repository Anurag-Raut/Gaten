import {
  downloadSpeechEngine,
  getCaptionSettings,
  onSpeechDownloadProgress,
  setSpeechMode as nativeSetSpeechMode,
} from "../../native/GatenCaptions";
import type {CaptionSettingsPayload, SpeechMode} from "../../native/GatenCaptions";
import type {DownloadProgressLike} from "./onboarding-steps";

export type {CaptionSettingsPayload, SpeechMode};

export type SpeechDownloadFailure = "unavailable" | "offline" | "storage" | "cancelled" | "unknown";

export type SpeechProgress = DownloadProgressLike & {engine: "enhanced"};

export const getSpeechSettings = (): Promise<CaptionSettingsPayload> => getCaptionSettings();

export const setSpeechMode = (mode: SpeechMode): Promise<CaptionSettingsPayload> =>
  nativeSetSpeechMode(mode);

export const downloadEnhancedSpeech = (): Promise<CaptionSettingsPayload> =>
  downloadSpeechEngine("enhanced");

export const subscribeSpeechProgress = (listener: (progress: SpeechProgress) => void): (() => void) =>
  onSpeechDownloadProgress((event) => {
    const complete = event.total > 0 && event.bytes >= event.total;
    listener({
      engine: "enhanced",
      phase: complete ? "verifying" : "downloading",
      bytesDone: event.bytes,
      bytesTotal: event.total,
    });
  });

export function classifySpeechDownloadError(error: unknown): SpeechDownloadFailure {
  const code =
    typeof error === "object" && error != null && "code" in error
      ? String((error as {code: unknown}).code)
      : "";
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  const text = `${code} ${message}`.toLowerCase();
  if (text.includes("cancel")) return "cancelled";
  if (text.includes("storage") || text.includes("space")) return "storage";
  if (text.includes("network") || text.includes("offline") || text.includes("connect")) {
    return "offline";
  }
  if (text.includes("unavailable") || text.includes("play")) return "unavailable";
  return "unknown";
}

export function speechFailureText(failure: SpeechDownloadFailure): string {
  switch (failure) {
    case "offline":
      return "Couldn't download. No connection.";
    case "storage":
      return "Couldn't download. Not enough storage on this device.";
    case "cancelled":
      return "Download cancelled.";
    case "unavailable":
      return "Couldn't download. Google Play is required for Enhanced.";
    default:
      return "Couldn't download.";
  }
}
