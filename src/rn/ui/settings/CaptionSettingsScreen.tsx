import React, {useCallback, useEffect, useRef, useState} from "react";
import {AppState, StyleSheet, Text, View} from "react-native";
import {useNavigation} from "@react-navigation/native";
import type {NativeStackNavigationProp} from "@react-navigation/native-stack";
import * as GatenCaptions from "../../native/GatenCaptions";
import type {AudioSource, CaptionSettingsPayload, SpeechMode} from "../../native/GatenCaptions";
import * as GatenHaptics from "../../native/GatenHaptics";
import * as GatenPlatform from "../../native/GatenPlatform";
import {
  DEVICE_AUDIO_CONSENT_NOTE,
  ENHANCED_SPEECH_FALLBACK_NOTE,
  ENHANCED_SPEECH_NAME,
  ENHANCED_SPEECH_PLAY_ONLY,
  ENHANCED_SPEECH_UNAVAILABLE,
  SPEECH_HELP_PARAGRAPHS,
  STANDARD_SPEECH_NAME,
  STANDARD_SPEECH_SHORT,
  enhancedSpeechShort,
  sessionStateLabel,
} from "../captions-copy";
import {Button, Icon, StatusDot} from "../components";
import {deleteModelActionLabel} from "../delete-model-confirm";
import {DeleteModelConfirmDialog} from "../DeleteModelConfirmDialog";
import {DownloadBar} from "../DownloadBar";
import {DownloadConfirmDialog} from "../DownloadConfirmDialog";
import {InkIcon} from "../InkIcon";
import {openSettingsPage, type SettingsStackParamList} from "../navigation";
import {downloadProgressText, type DownloadProgressLike} from "../onboarding/onboarding-steps";
import {PressableScale} from "../PressableScale";
import {BusySpinner} from "../review/review-ui";
import {useTheme} from "../theme";
import {shape, spacing, typeScale} from "../tokens";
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

function PillToggleGroup<T extends string>({
  options,
  value,
  onSelect,
}: {
  options: Array<{value: T; label: string}>;
  value: T;
  onSelect: (next: T) => void;
}) {
  const {colors} = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={{flexDirection: "row", flexWrap: "wrap", gap: spacing.s}}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{selected}}
            accessibilityLabel={option.label}
            onPress={() => {
              if (selected) return;
              void GatenHaptics.play("tick").catch(() => {});
              onSelect(option.value);
            }}
            style={{
              minHeight: 40,
              paddingHorizontal: spacing.l,
              borderRadius: shape.button,
              borderWidth: 1,
              borderColor: selected ? colors.accent : colors.outlineVariant,
              backgroundColor: selected ? colors.accentSubtle : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={[
                typeScale.labelMedium,
                {color: selected ? colors.onPrimaryContainer : colors.onSurface},
              ]}
            >
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

function SpeechModeRow({
  title,
  summary,
  summaryLive = false,
  badge,
  selected,
  disabled,
  onPress,
}: {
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
      <RowIcon name="mic" />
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
        activeEngine: event.activeEngine === "enhanced" ? "enhanced" : "standard",
        audioSource: event.audioSource === "mic" ? "mic" : "device",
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

  const selectAudioSource = (source: AudioSource) => {
    if (settings.audioSource === source) return;
    readSeq.current += 1;
    setSettings((prev) => ({...prev, audioSource: source}));
    void GatenCaptions.setAudioSource(source)
      .then((next) => {
        if (mounted.current) setSettings(next);
      })
      .catch(() => {
        void GatenPlatform.toast("Could not change audio source.");
        refresh();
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
  const engineName = settings.activeEngine === "enhanced" ? ENHANCED_SPEECH_NAME : STANDARD_SPEECH_NAME;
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

        <SettingsGroup title="Listen to" style={{marginTop: spacing.xl}}>
          <View style={{paddingVertical: spacing.m, gap: spacing.s}}>
            <PillToggleGroup<AudioSource>
              value={settings.audioSource}
              onSelect={selectAudioSource}
              options={[
                {value: "device", label: "Device audio"},
                {value: "mic", label: "Microphone"},
              ]}
            />
            {settings.audioSource === "device" && (
              <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
                {DEVICE_AUDIO_CONSENT_NOTE}
              </Text>
            )}
          </View>
        </SettingsGroup>

        <SettingsGroup title="Speech recognition" style={{marginTop: spacing.xl}}>
          <SpeechModeRow
            title={STANDARD_SPEECH_NAME}
            summary={STANDARD_SPEECH_SHORT}
            selected={settings.speechMode === "standard"}
            disabled={savingEngine || deletingPack}
            onPress={() => selectSpeechMode("standard")}
          />
          <View>
            <SpeechModeRow
              title={ENHANCED_SPEECH_NAME}
              badge="Recommended"
              summary={enhancedSummary}
              summaryLive={activeProgress != null}
              selected={settings.speechMode === "enhanced"}
              disabled={savingEngine || deletingPack}
              onPress={handleEnhancedPress}
            />
            {settings.speechPackInstalled && !isDownloading && (
              <View style={{alignItems: "flex-start", marginStart: 24, marginTop: -spacing.s, marginBottom: spacing.xs}}>
                <Button
                  variant="text"
                  label={deletingPack ? "Deleting" : deleteModelActionLabel(speechBytes)}
                  disabled={deletingPack || savingEngine}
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
    </>
  );
}
