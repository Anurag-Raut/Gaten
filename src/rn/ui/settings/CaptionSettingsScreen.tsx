import React, {useCallback, useEffect, useRef, useState} from "react";
import {AppState, StyleSheet, Text, View} from "react-native";
import {useNavigation} from "@react-navigation/native";
import type {NativeStackNavigationProp} from "@react-navigation/native-stack";
import * as GatenCaptions from "../../native/GatenCaptions";
import type {CaptionSettingsPayload, SpeechMode} from "../../native/GatenCaptions";
import * as GatenPlatform from "../../native/GatenPlatform";
import {
  ENHANCED_SPEECH_FALLBACK_NOTE,
  ENHANCED_SPEECH_NAME,
  ENHANCED_SPEECH_PLAY_ONLY,
  ENHANCED_SPEECH_UNAVAILABLE,
  GEMINI_SPEECH_NAME,
  GEMINI_SPEECH_SHORT,
  SPEECH_HELP_PARAGRAPHS,
  STANDARD_SPEECH_NAME,
  STANDARD_SPEECH_SHORT,
  enhancedSpeechShort,
  sessionStateLabel,
  speechModeName,
} from "../captions-copy";
import {Button, Icon, StatusDot} from "../components";
import {deleteModelActionLabel} from "../delete-model-confirm";
import {DeleteModelConfirmDialog} from "../DeleteModelConfirmDialog";
import {DownloadBar} from "../DownloadBar";
import {DownloadConfirmDialog} from "../DownloadConfirmDialog";
import {GeminiApiKeyDialog} from "../GeminiApiKeyDialog";
import type {IconName} from "../icons";
import {InkIcon} from "../InkIcon";
import {openSettingsPage, type SettingsStackParamList} from "../navigation";
import {downloadProgressText, type DownloadProgressLike} from "../onboarding/onboarding-steps";
import {PressableScale} from "../PressableScale";
import {BusySpinner} from "../review/review-ui";
import {useTheme} from "../theme";
import {spacing, typeScale} from "../tokens";
import {captionPresetName} from "./CaptionStyleScreen";
import {
  RowIcon,
  SettingsGroup,
  SettingsPageScaffold,
  SettingsRow,
  useLookupModeRequest,
} from "./settings-components";

const SPEECH_DOWNLOAD_REASON =
  "Recognizes Japanese speech better in videos and background music, then works offline.";

function RecommendedBadge({label}: {label: string}) {
  const {colors} = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.accentSubtle,
        borderRadius: 6,
        paddingHorizontal: spacing.s,
        paddingVertical: 1,
      }}
    >
      <Text style={[typeScale.labelSmall, {color: colors.onPrimaryContainer}]}>{label}</Text>
    </View>
  );
}

function SpeechModeRow({
  icon,
  title,
  summary,
  summaryLive = false,
  badge,
  selected,
  disabled,
  onPress,
}: {
  icon: IconName;
  title: string;
  summary: string;
  summaryLive?: boolean;
  badge?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const {colors} = useTheme();
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityState={{selected, disabled}}
      accessibilityLabel={badge != null ? `${title}, ${badge}` : title}
      accessibilityHint={summary}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.m,
        minHeight: 60,
        paddingVertical: spacing.m,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <RowIcon name={icon} />
      <View style={{flex: 1, minWidth: 0}}>
        <View style={{flexDirection: "row", alignItems: "center", gap: spacing.s}}>
          <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>{title}</Text>
          {badge != null && <RecommendedBadge label={badge} />}
        </View>
        <Text
          accessibilityLiveRegion={summaryLive ? "polite" : undefined}
          style={[typeScale.bodySmall, {color: colors.onSurfaceVariant, marginTop: spacing.xs}]}
        >
          {summary}
        </Text>
      </View>
      {selected && <Icon name="check" size={20} color={colors.accent} />}
    </PressableScale>
  );
}

function TileRow({added, onAdd}: {added: boolean; onAdd: () => void}) {
  const {colors} = useTheme();
  return (
    <View style={{minHeight: 60, flexDirection: "row", alignItems: "center", gap: spacing.m}}>
      <RowIcon name="widgets" />
      <Text style={[typeScale.titleMedium, {color: colors.onSurface, flex: 1}]}>Quick Settings tile</Text>
      {added ? (
        <Text style={[typeScale.labelMedium, {color: colors.onSurfaceVariant}]}>Added</Text>
      ) : (
        <Button variant="text" label="Add tile" onPress={onAdd} style={{marginEnd: -spacing.m}} />
      )}
    </View>
  );
}

function AccessibilityNotice({onTurnOn}: {onTurnOn: () => void}) {
  const {colors} = useTheme();
  return (
    <View
      style={{
        minHeight: 56,
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.m,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.outlineVariant,
      }}
    >
      <InkIcon name="shield" size={22} color={colors.iconSecondary} />
      <Text style={[typeScale.bodyMedium, {color: colors.onSurface, flex: 1}]}>
        Allow accessibility to show captions
      </Text>
      <Button variant="text" label="Turn on" onPress={onTurnOn} style={{marginEnd: -spacing.m}} />
    </View>
  );
}

export function CaptionSettingsScreen({onClose}: {onClose: () => void}) {
  const {colors} = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<SettingsStackParamList>>();
  const {request: requestLookupMode, dialog: lookupDialog} = useLookupModeRequest();
  const [settings, setSettings] = useState<CaptionSettingsPayload>(
    GatenCaptions.DEFAULT_CAPTION_SETTINGS,
  );
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressLike | null>(null);
  const [confirmingDownload, setConfirmingDownload] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [addingGeminiKey, setAddingGeminiKey] = useState(false);
  const [savingGeminiKey, setSavingGeminiKey] = useState(false);
  const [removingGeminiKey, setRemovingGeminiKey] = useState(false);
  const [geminiKeyError, setGeminiKeyError] = useState<string | null>(null);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [deletingPack, setDeletingPack] = useState(false);
  const [savingEngine, setSavingEngine] = useState(false);
  const [togglingSession, setTogglingSession] = useState(false);
  const readSeq = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(() => {
    readSeq.current += 1;
    const seq = readSeq.current;
    void GatenCaptions.getCaptionSettings()
      .then((next) => {
        if (seq === readSeq.current && mounted.current) setSettings(next);
      })
      .catch(() => {
        if (seq === readSeq.current && mounted.current) {
          void GatenPlatform.toast("Could not read live caption settings.");
        }
      });
  }, []);

  useEffect(() => {
    refresh();
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    const focusSub = navigation.addListener("focus", refresh);
    const unsubState = GatenCaptions.onCaptionStateChanged((event) => {
      if (!mounted.current) return;
      setSettings((prev) => ({
        ...prev,
        sessionState:
          event.sessionState === "idle" ||
          event.sessionState === "starting" ||
          event.sessionState === "listening" ||
          event.sessionState === "paused" ||
          event.sessionState === "error"
            ? event.sessionState
            : prev.sessionState,
        activeEngine:
          event.activeEngine === "gemini"
            ? "gemini"
            : event.activeEngine === "enhanced"
              ? "enhanced"
              : "standard",
        silenceDetected: event.silenceDetected,
        errorMessage: event.errorMessage,
        speechPackMissing: event.speechPackMissing === true,
      }));
    });
    const unsubProgress = GatenCaptions.onSpeechDownloadProgress((event) => {
      if (!mounted.current) return;
      const complete = event.total > 0 && event.bytes >= event.total;
      setDownloadProgress({
        phase: complete ? "verifying" : "downloading",
        bytesDone: event.bytes,
        bytesTotal: event.total,
      });
    });
    return () => {
      readSeq.current += 1;
      appSub.remove();
      focusSub();
      unsubState();
      unsubProgress();
    };
  }, [navigation, refresh]);

  const isDownloading = downloadRequested || settings.speechPackDownloading;

  useEffect(() => {
    if (!isDownloading) return;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [isDownloading, refresh]);

  const selectSpeechMode = (mode: SpeechMode) => {
    if (savingEngine || settings.speechMode === mode) return;
    readSeq.current += 1;
    setSavingEngine(true);
    setSettings((prev) => ({...prev, speechMode: mode}));
    void GatenCaptions.setSpeechMode(mode)
      .then((next) => {
        if (mounted.current) setSettings(next);
      })
      .catch(() => {
        void GatenPlatform.toast("Could not change speech engine.");
        refresh();
      })
      .finally(() => {
        if (mounted.current) setSavingEngine(false);
      });
  };

  const speechBytes =
    settings.speechPackTotalBytes > 0 ? settings.speechPackTotalBytes : settings.speechPackApproxBytes;

  const startEnhancedDownload = () => {
    if (!mounted.current || isDownloading) return;
    setDownloadRequested(true);
    setDownloadProgress({
      phase: "downloading",
      bytesDone: settings.speechPackDownloadBytes,
      bytesTotal: speechBytes,
    });
    void GatenCaptions.downloadSpeechEngine("enhanced")
      .then((next) => {
        if (mounted.current) {
          setSettings(next);
          setDownloadProgress(null);
        }
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Enhanced speech model could not be downloaded.";
        void GatenPlatform.toast(message);
        refresh();
      })
      .finally(() => {
        if (mounted.current) setDownloadRequested(false);
      });
  };

  const startDeleteSpeechPack = () => {
    if (!mounted.current || deletingPack || isDownloading) return;
    readSeq.current += 1;
    setDeletingPack(true);
    void GatenCaptions.deleteSpeechPack()
      .then((next) => {
        if (mounted.current) {
          setSettings(next);
          setDownloadProgress(null);
        }
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Enhanced speech model could not be deleted.";
        void GatenPlatform.toast(message);
        refresh();
      })
      .finally(() => {
        if (mounted.current) setDeletingPack(false);
      });
  };

  const handleEnhancedPress = () => {
    if (deletingPack) return;
    if (settings.speechPackInstalled) {
      selectSpeechMode("enhanced");
      return;
    }
    if (!settings.canDownloadSpeechPack) {
      void GatenPlatform.toast(ENHANCED_SPEECH_UNAVAILABLE);
      return;
    }
    if (!isDownloading && !savingEngine) {
      setConfirmingDownload(true);
    }
  };

  const handleSaveGeminiKey = (apiKey: string) => {
    if (!mounted.current || savingGeminiKey) return;
    readSeq.current += 1;
    setSavingGeminiKey(true);
    setGeminiKeyError(null);
    void GatenCaptions.setGeminiApiKey(apiKey)
      .then((next) => {
        if (mounted.current) {
          setSettings(next);
          setAddingGeminiKey(false);
          setGeminiKeyError(null);
        }
      })
      .catch((error: unknown) => {
        if (mounted.current) {
          const message =
            error instanceof Error && error.message
              ? error.message
              : "Could not save the Gemini API key.";
          setGeminiKeyError(message);
        }
      })
      .finally(() => {
        if (mounted.current) setSavingGeminiKey(false);
      });
  };

  const handleRemoveGeminiKey = () => {
    if (!mounted.current || removingGeminiKey || savingEngine) return;
    readSeq.current += 1;
    setRemovingGeminiKey(true);
    void GatenCaptions.clearGeminiApiKey()
      .then((next) => {
        if (mounted.current) setSettings(next);
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not remove the Gemini API key.";
        void GatenPlatform.toast(message);
        refresh();
      })
      .finally(() => {
        if (mounted.current) setRemovingGeminiKey(false);
      });
  };

  const isSessionActive =
    settings.sessionState === "listening" ||
    settings.sessionState === "starting" ||
    settings.sessionState === "paused";

  const handleToggleSession = () => {
    if (togglingSession) return;
    if (!isSessionActive && !settings.accessibilityEnabled) {
      requestLookupMode();
      return;
    }
    setTogglingSession(true);
    const action = isSessionActive ? GatenCaptions.stopCaptions() : GatenCaptions.startCaptions();
    void action
      .then(() => refresh())
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message ? error.message : "Could not toggle live captions.";
        void GatenPlatform.toast(message);
      })
      .finally(() => {
        if (mounted.current) setTogglingSession(false);
      });
  };

  const handleRequestTile = () => {
    void GatenCaptions.requestAddCaptionTile()
      .then((result) => {
        if (result === "added" || result === "already_added") {
          if (mounted.current) setSettings((prev) => ({...prev, tileAdded: true}));
        } else if (result === "declined") {
          void GatenPlatform.toast("Quick Settings tile was not added.");
        } else {
          void GatenPlatform.toast("Add the Live captions tile from your Quick Settings editor.");
        }
      })
      .catch(() => {
        void GatenPlatform.toast("Could not request Quick Settings tile.");
      });
  };

  const handleDownloadJapaneseSpeech = () => {
    void GatenCaptions.requestJapaneseSpeechDownload().catch(() => {
      void GatenPlatform.toast("Could not open speech settings.");
    });
  };

  const activeProgress: DownloadProgressLike | null = isDownloading
    ? (downloadProgress ?? {
        phase: "downloading",
        bytesDone: settings.speechPackDownloadBytes,
        bytesTotal: speechBytes,
      })
    : null;

  const enhancedSummary =
    activeProgress != null
      ? downloadProgressText(activeProgress)
      : !settings.speechPackInstalled && !settings.canDownloadSpeechPack
        ? ENHANCED_SPEECH_PLAY_ONLY
        : enhancedSpeechShort(settings.speechPackInstalled, speechBytes);

  const hasError = settings.sessionState === "error";
  const engineName = speechModeName(settings.activeEngine);
  const statusLine = hasError
    ? settings.errorMessage != null && settings.errorMessage !== ""
      ? settings.errorMessage
      : sessionStateLabel("error")
    : settings.sessionState === "listening"
      ? settings.silenceDetected
        ? "Listening · Waiting for audio"
        : `Listening · ${engineName}`
      : isSessionActive
        ? sessionStateLabel(settings.sessionState)
        : null;

  return (
    <>
      <SettingsPageScaffold title="Live captions" onClose={onClose} help={SPEECH_HELP_PARAGRAPHS}>
        <View style={{marginTop: spacing.m, gap: spacing.m}}>
          {!settings.accessibilityEnabled && <AccessibilityNotice onTurnOn={requestLookupMode} />}

          <Button
            variant={isSessionActive ? "outlined" : "filled"}
            label={isSessionActive ? "Stop live captions" : "Start live captions"}
            leading={(ink) => <Icon name={isSessionActive ? "stop" : "play_arrow"} size={20} color={ink} />}
            disabled={togglingSession}
            onPress={handleToggleSession}
            fullWidth
          />

          {statusLine != null && (
            <View
              accessibilityLiveRegion="polite"
              style={{flexDirection: "row", alignItems: "center", gap: spacing.s, marginTop: -spacing.xs}}
            >
              <StatusDot
                tone={
                  hasError
                    ? "warning"
                    : settings.sessionState === "listening" && !settings.silenceDetected
                      ? "connected"
                      : "neutral"
                }
              />
              <Text
                style={[
                  typeScale.description,
                  {color: hasError ? colors.error : colors.onSurfaceVariant, flex: 1},
                ]}
              >
                {statusLine}
              </Text>
              {hasError && settings.speechPackMissing && (
                <Button
                  variant="text"
                  label="Download"
                  onPress={handleDownloadJapaneseSpeech}
                  style={{marginEnd: -spacing.m}}
                />
              )}
            </View>
          )}
        </View>

        <SettingsGroup title="Speech recognition" style={{marginTop: spacing.xl}}>
          <SpeechModeRow
            icon="mic"
            title={STANDARD_SPEECH_NAME}
            summary={STANDARD_SPEECH_SHORT}
            selected={settings.speechMode === "standard"}
            disabled={savingEngine || deletingPack || removingGeminiKey}
            onPress={() => selectSpeechMode("standard")}
          />
          <View>
            <SpeechModeRow
              icon="memory"
              title={ENHANCED_SPEECH_NAME}
              badge="Recommended"
              summary={enhancedSummary}
              summaryLive={activeProgress != null}
              selected={settings.speechMode === "enhanced"}
              disabled={savingEngine || deletingPack || removingGeminiKey}
              onPress={handleEnhancedPress}
            />
            {settings.speechPackInstalled && !isDownloading && (
              <View style={{alignItems: "flex-start", marginStart: 24, marginTop: -spacing.s, marginBottom: spacing.xs}}>
                <Button
                  variant="text"
                  label={deletingPack ? "Deleting" : deleteModelActionLabel(speechBytes)}
                  disabled={deletingPack || savingEngine || removingGeminiKey}
                  leading={deletingPack ? (ink) => <BusySpinner size={16} color={ink} /> : undefined}
                  onPress={() => setConfirmingDelete(true)}
                />
              </View>
            )}
            {!settings.speechPackInstalled && activeProgress != null && (
              <View style={{marginBottom: spacing.m, marginStart: 24 + spacing.m}}>
                <DownloadBar progress={activeProgress} />
              </View>
            )}
            {!settings.speechPackInstalled &&
              activeProgress == null &&
              settings.speechMode === "enhanced" && (
                <Text
                  style={[
                    typeScale.bodySmall,
                    {color: colors.onSurfaceVariant, marginStart: 24 + spacing.m, marginBottom: spacing.m},
                  ]}
                >
                  {ENHANCED_SPEECH_FALLBACK_NOTE}
                </Text>
              )}
          </View>
          <View>
            <SpeechModeRow
              icon="cloud"
              title={GEMINI_SPEECH_NAME}
              summary={GEMINI_SPEECH_SHORT}
              selected={settings.speechMode === "gemini"}
              disabled={savingEngine || deletingPack || removingGeminiKey || !settings.hasGeminiKey}
              onPress={() => selectSpeechMode("gemini")}
            />
            <View style={{alignItems: "flex-start", marginStart: 24, marginTop: -spacing.s, marginBottom: spacing.xs}}>
              {settings.hasGeminiKey ? (
                <Button
                  variant="text"
                  label={removingGeminiKey ? "Removing" : "Remove key"}
                  disabled={removingGeminiKey || savingEngine || deletingPack}
                  leading={removingGeminiKey ? (ink) => <BusySpinner size={16} color={ink} /> : undefined}
                  onPress={handleRemoveGeminiKey}
                />
              ) : (
                <Button
                  variant="text"
                  label="Add API key"
                  disabled={savingEngine || deletingPack || removingGeminiKey}
                  onPress={() => {
                    setGeminiKeyError(null);
                    setAddingGeminiKey(true);
                  }}
                />
              )}
            </View>
          </View>
        </SettingsGroup>

        <SettingsGroup title="Appearance & shortcuts" style={{marginTop: spacing.xl}}>
          <SettingsRow
            icon="palette"
            title="Style"
            value={captionPresetName(settings.style)}
            onPress={() => openSettingsPage(navigation, "caption-style")}
          />
          <TileRow added={settings.tileAdded} onAdd={handleRequestTile} />
        </SettingsGroup>

        <View style={{height: spacing.xl}} />
      </SettingsPageScaffold>

      {lookupDialog}

      {confirmingDownload && (
        <DownloadConfirmDialog
          name={ENHANCED_SPEECH_NAME}
          bytes={speechBytes}
          reason={SPEECH_DOWNLOAD_REASON}
          onCancel={() => setConfirmingDownload(false)}
          onConfirm={() => {
            setConfirmingDownload(false);
            startEnhancedDownload();
          }}
        />
      )}

      {confirmingDelete && (
        <DeleteModelConfirmDialog
          kind="speech"
          bytes={speechBytes}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            startDeleteSpeechPack();
          }}
        />
      )}

      {addingGeminiKey && (
        <GeminiApiKeyDialog
          saving={savingGeminiKey}
          error={geminiKeyError}
          onClearError={() => setGeminiKeyError(null)}
          onCancel={() => {
            setAddingGeminiKey(false);
            setGeminiKeyError(null);
          }}
          onSave={handleSaveGeminiKey}
        />
      )}
    </>
  );
}
