/**
 * The small facts about the app the settings pages put on screen: the version, the dictionary's
 * schema version, whether lookup mode is on, the support popup's own state, how far the first-run
 * setup flow has got, and what Home's "Looked up often" has taught about its swipes.
 */
import { NativeModules } from "react-native";

interface GatenAppInfoNative {
  getAppVersion(): Promise<string>;
  getDiagnosticsInfo?(): Promise<DiagnosticsInfo>;
  getDictionarySchemaVersion(): Promise<number>;
  isLookupModeActive(): Promise<boolean>;
  getSupportPromptState(): Promise<SupportPromptState>;
  recordSupportAppOpen(): Promise<number>;
  dismissSupportPrompt(permanent: boolean): Promise<void>;
  getOnboardingStep(): Promise<number>;
  setOnboardingStep(step: number): Promise<void>;
  getFrequentSwipeTips?(): Promise<FrequentSwipeTips>;
  markFrequentSwipePeekShown?(): Promise<void>;
  markFrequentSwipeUsed?(): Promise<void>;
}

/** What Home's "Looked up often" remembers about teaching its swipes. */
export interface FrequentSwipeTips {
  /** True once the one-time peek has played on the first row. */
  peekShown: boolean;
  /** True once the reader has completed a swipe; the hint line is then gone for good. */
  swiped: boolean;
}

/** Non-PII app and device details formatted into user-initiated bug reports. */
export interface DiagnosticsInfo {
  appVersion: string;
  versionCode: number;
  androidRelease: string;
  androidSdk: number;
  manufacturer: string;
  model: string;
}

/** The support popup's own state, as the Kotlin `getSupportPromptState` map reports it. */
export interface SupportPromptState {
  /** How many times the app has been opened, across launches. */
  openCount: number;
  /** True once the reader chose "Don't ask again". */
  never: boolean;
  /** Epoch millis before which "Maybe later" holds the popup back (3, 7, 14, then 30 days); 0 until chosen. */
  nextEligibleAt: number;
}

const GatenAppInfo = NativeModules.GatenAppInfo as GatenAppInfoNative;
const nativeAppInfo = NativeModules.GatenAppInfo as GatenAppInfoNative | undefined;

/** The app's own version name. */
export function getAppVersion(): Promise<string> {
  return GatenAppInfo.getAppVersion();
}

/**
 * Non-PII build and device details for bug reports. Falls back gracefully on older builds or
 * off-device test environments where `getDiagnosticsInfo` is absent.
 */
export async function getDiagnosticsInfo(): Promise<DiagnosticsInfo> {
  const fn = nativeAppInfo?.getDiagnosticsInfo;
  if (typeof fn === "function") {
    return fn.call(nativeAppInfo);
  }
  const appVersion =
    typeof nativeAppInfo?.getAppVersion === "function"
      ? await nativeAppInfo.getAppVersion().catch(() => "")
      : "";
  return {
    appVersion,
    versionCode: 0,
    androidRelease: "",
    androidSdk: 0,
    manufacturer: "",
    model: "",
  };
}

/** The dictionary schema the bundled database was built for (`PRAGMA user_version`). */
export function getDictionarySchemaVersion(): Promise<number> {
  return GatenAppInfo.getDictionarySchemaVersion();
}

/**
 * Whether lookup mode is on: Gaten's accessibility service is enabled in the system's own
 * settings. That grant is given outside the app, so re-check on every resume rather than caching.
 */
export function isLookupModeActive(): Promise<boolean> {
  return GatenAppInfo.isLookupModeActive();
}

/**
 * The support popup's stored state: the app-open count, whether it was silenced for good, and the
 * earliest moment it may be offered again. Read on each launch, since only this device's own
 * dismissals move it.
 */
export function getSupportPromptState(): Promise<SupportPromptState> {
  return GatenAppInfo.getSupportPromptState();
}

/** Counts one app open and resolves the running total. */
export function recordSupportAppOpen(): Promise<number> {
  return GatenAppInfo.recordSupportAppOpen();
}

/** Records a dismissal: `permanent` is "Don't ask again", otherwise "Maybe later". */
export function dismissSupportPrompt(permanent: boolean): Promise<void> {
  return GatenAppInfo.dismissSupportPrompt(permanent);
}

/**
 * How far the first-run setup flow has got: 0, 1 or 2 is the page being shown and 3 means it is
 * finished. A device that has never stored it answers 0, so the flow runs on the first launch.
 */
export function getOnboardingStep(): Promise<number> {
  return GatenAppInfo.getOnboardingStep();
}

/**
 * Stores the onboarding step — the page being shown, or 3 once the flow is finished. The shell
 * writes the next step before it shows the next page, so a page on screen is never ahead of what
 * is stored.
 */
export function setOnboardingStep(step: number): Promise<void> {
  return GatenAppInfo.setOnboardingStep(step);
}

/**
 * What "Looked up often" remembers about teaching its swipes. A build without the native methods
 * answers as if both had happened, so nothing is taught over and over.
 */
export function getFrequentSwipeTips(): Promise<FrequentSwipeTips> {
  const fn = nativeAppInfo?.getFrequentSwipeTips;
  if (typeof fn !== "function") return Promise.resolve({peekShown: true, swiped: true});
  return fn.call(nativeAppInfo);
}

/** Records that the one-time swipe peek has played. */
export function markFrequentSwipePeekShown(): Promise<void> {
  const fn = nativeAppInfo?.markFrequentSwipePeekShown;
  return typeof fn === "function" ? fn.call(nativeAppInfo) : Promise.resolve();
}

/** Records the reader's first completed swipe, which retires the hint line. */
export function markFrequentSwipeUsed(): Promise<void> {
  const fn = nativeAppInfo?.markFrequentSwipeUsed;
  return typeof fn === "function" ? fn.call(nativeAppInfo) : Promise.resolve();
}
