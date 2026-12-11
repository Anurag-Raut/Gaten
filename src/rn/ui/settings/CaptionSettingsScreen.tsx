import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
  AppState,
  PanResponder,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Svg, {Defs, LinearGradient, Rect, Stop, Circle, Path} from "react-native-svg";
import * as GatenCaptions from "../../native/GatenCaptions";
import type {
  AudioSource,
  CaptionBoxLayoutPayload,
  CaptionSettingsPayload,
  CaptionStylePayload,
  SpeechMode,
  TextOutline,
} from "../../native/GatenCaptions";
import * as GatenHaptics from "../../native/GatenHaptics";
import * as GatenPlatform from "../../native/GatenPlatform";
import {
  ENHANCED_SPEECH_FALLBACK_NOTE,
  ENHANCED_SPEECH_NAME,
  ENHANCED_SPEECH_UNAVAILABLE,
  SAMPLE_CAPTIONS,
  SIMULATED_LINES,
  SPEECH_HELP_PARAGRAPHS,
  STANDARD_SPEECH_NAME,
  sessionStateLabel,
  speechModeSummary,
  speechReadyLine,
} from "../captions-copy";
import {Button, Icon, Notice, SectionLabel, StatusDot} from "../components";
import {DialogShell} from "../DialogShell";
import {DownloadBar} from "../DownloadBar";
import {DownloadConfirmDialog} from "../DownloadConfirmDialog";
import {downloadProgressText, type DownloadProgressLike} from "../onboarding/onboarding-steps";
import {PressableScale} from "../PressableScale";
import {useTheme} from "../theme";
import {CONTENT_COLUMN, contentInsetFor, shape, spacing, typeScale} from "../tokens";
import {
  RowIcon,
  SettingsGroup,
  SettingsPageScaffold,
  SettingsRow,
  SwitchRow,
  TextField,
  useLookupModeRequest,
} from "./settings-components";

type PreviewOrientation = "landscape" | "portrait";

interface StylePreset {
  id: string;
  label: string;
  patch: Partial<CaptionStylePayload>;
}

const STYLE_PRESETS: StylePreset[] = [
  {
    id: "classic",
    label: "Classic Dark",
    patch: {
      boxColor: "#101114",
      boxOpacity: 0.78,
      textColor: "#FFFFFF",
      textOpacity: 1,
      textOutline: "thin",
      textShadow: true,
    },
  },
  {
    id: "black",
    label: "Pure Black",
    patch: {
      boxColor: "#000000",
      boxOpacity: 0.92,
      textColor: "#FFFFFF",
      textOpacity: 1,
      textOutline: "none",
      textShadow: false,
    },
  },
  {
    id: "cinema",
    label: "Warm Cinema",
    patch: {
      boxColor: "#1B1714",
      boxOpacity: 0.72,
      textColor: "#FBF3DF",
      textOpacity: 1,
      textOutline: "thin",
      textShadow: true,
    },
  },
  {
    id: "broadcast",
    label: "Broadcast Yellow",
    patch: {
      boxColor: "#000000",
      boxOpacity: 0.65,
      textColor: "#FFE047",
      textOpacity: 1,
      textOutline: "thick",
      textShadow: true,
    },
  },
  {
    id: "paper",
    label: "Light Paper",
    patch: {
      boxColor: "#F5F5F6",
      boxOpacity: 0.92,
      textColor: "#17171A",
      textOpacity: 1,
      textOutline: "none",
      textShadow: false,
    },
  },
];

const TEXT_COLOR_SWATCHES = [
  {label: "White", hex: "#FFFFFF"},
  {label: "Warm Cream", hex: "#FBF3DF"},
  {label: "Yellow", hex: "#FFE047"},
  {label: "Mint", hex: "#7CE8BE"},
  {label: "Sky", hex: "#8AD4FF"},
  {label: "Ink", hex: "#17171A"},
];

const BOX_COLOR_SWATCHES = [
  {label: "Charcoal", hex: "#101114"},
  {label: "Black", hex: "#000000"},
  {label: "Warm Slate", hex: "#1B1714"},
  {label: "Navy", hex: "#121A2B"},
  {label: "Plum", hex: "#231526"},
  {label: "Paper", hex: "#F5F5F6"},
];

const OUTLINE_OFFSETS_THIN: ReadonlyArray<[number, number]> = [
  [-0.9, 0],
  [0.9, 0],
  [0, -0.9],
  [0, 0.9],
];

const OUTLINE_OFFSETS_THICK: ReadonlyArray<[number, number]> = [
  [-1.6, 0],
  [1.6, 0],
  [0, -1.6],
  [0, 1.6],
  [-1.2, -1.2],
  [1.2, -1.2],
  [-1.2, 1.2],
  [1.2, 1.2],
];

const SPEECH_DOWNLOAD_REASON =
  "Recognizes Japanese speech better in videos and background music, then works offline.";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`;
  }
  return null;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) {
    return `rgba(0, 0, 0, ${alpha})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`;
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 180;
}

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

function PillToggleGroup<T extends string | number>({
  options,
  value,
  onSelect,
  disabled = false,
}: {
  options: Array<{value: T; label: string; accessibilityLabel?: string}>;
  value: T;
  onSelect: (next: T) => void;
  disabled?: boolean;
}) {
  const {colors} = useTheme();
  return (
    <View style={{flexDirection: "row", flexWrap: "wrap", gap: spacing.s}}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{selected, disabled}}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            disabled={disabled}
            onPress={() => {
              if (option.value === value) return;
              void GatenHaptics.play("tick").catch(() => {});
              onSelect(option.value);
            }}
            style={{
              minHeight: 38,
              paddingHorizontal: spacing.m,
              paddingVertical: spacing.xs,
              borderRadius: shape.button,
              borderWidth: 1,
              borderColor: selected ? colors.accent : colors.outlineVariant,
              backgroundColor: selected ? colors.accentSubtle : colors.surface,
              alignItems: "center",
              justifyContent: "center",
              opacity: disabled ? 0.5 : 1,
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

function PreviewCaptionLine({
  text,
  fontSize,
  lineHeight,
  textColor,
  textOpacity,
  textOutline,
  textShadow,
}: {
  text: string;
  fontSize: number;
  lineHeight: number;
  textColor: string;
  textOpacity: number;
  textOutline: TextOutline;
  textShadow: boolean;
}) {
  const ink = hexToRgba(textColor, textOpacity);
  const strokeInk = hexToRgba("#000000", textOpacity * 0.92);
  const offsets =
    textOutline === "thick"
      ? OUTLINE_OFFSETS_THICK
      : textOutline === "thin"
        ? OUTLINE_OFFSETS_THIN
        : [];
  const baseStyle = {
    fontSize,
    lineHeight,
    fontWeight: "600" as const,
  };
  return (
    <View style={{position: "relative"}}>
      {offsets.map(([dx, dy], idx) => (
        <Text
          key={idx}
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            baseStyle,
            {
              position: "absolute",
              left: dx,
              top: dy,
              right: -dx,
              color: strokeInk,
            },
          ]}
        >
          {text}
        </Text>
      ))}
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[
          baseStyle,
          {color: ink},
          textShadow
            ? {
                textShadowColor: hexToRgba("#000000", 0.85 * textOpacity),
                textShadowOffset: {width: 0, height: 1.5},
                textShadowRadius: 4,
              }
            : null,
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

function LivePreviewStage({
  styleConfig,
  orientation,
  onOrientationChange,
}: {
  styleConfig: CaptionStylePayload;
  orientation: PreviewOrientation;
  onOrientationChange: (next: PreviewOrientation) => void;
}) {
  const {colors} = useTheme();
  const {width} = useWindowDimensions();
  const inset = contentInsetFor(width);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [simulateLive, setSimulateLive] = useState(false);
  const [simTick, setSimTick] = useState(0);

  useEffect(() => {
    if (!simulateLive) return;
    const timer = setInterval(() => {
      setSimTick((prev) => prev + 1);
    }, 1350);
    return () => clearInterval(timer);
  }, [simulateLive]);

  const displayedLines = useMemo(() => {
    const raw = simulateLive
      ? Array.from({length: Math.max(1, styleConfig.maxLines)}, (_, idx) => {
          const lineIdx = (simTick + idx) % SIMULATED_LINES.length;
          return SIMULATED_LINES[lineIdx];
        })
      : SAMPLE_CAPTIONS[sampleIndex % SAMPLE_CAPTIONS.length];
    return raw.slice(-Math.max(1, styleConfig.maxLines));
  }, [sampleIndex, simTick, simulateLive, styleConfig.maxLines]);

  const stageColumnWidth = Math.min(width - inset * 2, 560 - inset * 2);
  const stageMaxHeight = 166;
  const frameWidth =
    orientation === "landscape"
      ? Math.min(stageColumnWidth, Math.round(stageMaxHeight * (16 / 9)))
      : Math.round(stageMaxHeight * (9 / 16));
  const frameHeight =
    orientation === "landscape"
      ? Math.round(frameWidth * (9 / 16))
      : stageMaxHeight;

  const layout =
    orientation === "landscape"
      ? styleConfig.landscapeLayout
      : styleConfig.portraitLayout;

  const referenceWidthDp = orientation === "landscape" ? 640 : 360;
  const scale = frameWidth / referenceWidthDp;

  const boxWidth = clamp(layout.widthRatio, 0.35, 1) * frameWidth;
  const boxLeft = clamp(
    layout.xRatio * frameWidth,
    4,
    Math.max(4, frameWidth - boxWidth - 4),
  );
  const scaledFontSize = Math.max(7, styleConfig.fontSizeSp * scale);
  const scaledLineHeight = scaledFontSize * 1.38;
  const padV = Math.max(3, 8 * scale);
  const padH = Math.max(5, 14 * scale);
  const explicitBoxHeight =
    layout.heightDp > 0
      ? clamp(layout.heightDp * scale, scaledLineHeight + padV * 2, frameHeight * 0.72)
      : undefined;
  const estimatedBoxHeight =
    explicitBoxHeight ??
    Math.min(
      frameHeight * 0.65,
      Math.max(1, displayedLines.length) * scaledLineHeight + padV * 2,
    );
  const playerBarReserve = 14;
  const boxTop = clamp(
    layout.yRatio * frameHeight,
    4,
    Math.max(4, frameHeight - estimatedBoxHeight - playerBarReserve),
  );

  const cycleSample = () => {
    void GatenHaptics.play("tick").catch(() => {});
    if (simulateLive) {
      setSimTick((prev) => prev + 1);
    } else {
      setSampleIndex((prev) => (prev + 1) % SAMPLE_CAPTIONS.length);
    }
  };

  return (
    <View
      style={{
        backgroundColor: colors.background,
        borderBottomWidth: 1,
        borderBottomColor: colors.outlineVariant,
        paddingTop: spacing.s,
        paddingBottom: spacing.m,
      }}
    >
      <View style={[CONTENT_COLUMN, {paddingHorizontal: inset}]}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: spacing.s,
            marginBottom: spacing.s,
          }}
        >
          <PillToggleGroup
            value={orientation}
            onSelect={onOrientationChange}
            options={[
              {value: "landscape", label: "Landscape 16:9"},
              {value: "portrait", label: "Portrait 9:16"},
            ]}
          />
          <PressableScale
            accessibilityRole="switch"
            accessibilityState={{checked: simulateLive}}
            accessibilityLabel="Simulate live rolling captions"
            onPress={() => {
              void GatenHaptics.play("tick").catch(() => {});
              setSimulateLive((prev) => !prev);
            }}
            style={{
              minHeight: 38,
              paddingHorizontal: spacing.m,
              borderRadius: shape.button,
              borderWidth: 1,
              borderColor: simulateLive ? colors.accent : colors.outlineVariant,
              backgroundColor: simulateLive ? colors.accentSubtle : colors.surface,
              flexDirection: "row",
              alignItems: "center",
              gap: spacing.xs,
            }}
          >
            <StatusDot tone={simulateLive ? "connected" : "neutral"} />
            <Text
              style={[
                typeScale.labelMedium,
                {color: simulateLive ? colors.onPrimaryContainer : colors.onSurfaceVariant},
              ]}
            >
              Simulate live
            </Text>
          </PressableScale>
        </View>

        <View style={{alignItems: "center"}}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Caption preview stage. Tap to cycle Japanese sample text."
            onPress={cycleSample}
            style={{
              width: frameWidth,
              height: frameHeight,
              borderRadius: shape.small,
              overflow: "hidden",
              borderWidth: 1,
              borderColor: colors.outlineVariant,
              backgroundColor: "#141821",
            }}
          >
            <Svg
              width={frameWidth}
              height={frameHeight}
              viewBox="0 0 320 180"
              preserveAspectRatio="xMidYMid slice"
              style={{position: "absolute", left: 0, top: 0}}
            >
              <Defs>
                <LinearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0%" stopColor="#E9EEF6" />
                  <Stop offset="48%" stopColor="#94B5D9" />
                  <Stop offset="100%" stopColor="#1B2230" />
                </LinearGradient>
                <LinearGradient id="shadowZone" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#1E2534" stopOpacity="0.25" />
                  <Stop offset="100%" stopColor="#090B10" stopOpacity="0.96" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="320" height="180" fill="url(#sky)" />
              <Circle cx="72" cy="48" r="34" fill="#FFFDF4" fillOpacity="0.92" />
              <Path
                d="M0 118 L66 78 L128 112 L198 62 L272 108 L320 84 L320 180 L0 180 Z"
                fill="url(#shadowZone)"
              />
              <Rect x="176" y="40" width="144" height="140" fill="#0B0D12" fillOpacity="0.58" />
              <Rect x="22" y="18" width="110" height="120" rx="14" fill="#FFFFFF" fillOpacity="0.32" />
            </Svg>

            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                height: 18,
                paddingHorizontal: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: "rgba(0,0,0,0.42)",
              }}
            >
              <View style={{width: 5, height: 5, borderRadius: 2.5, backgroundColor: "#FFFFFF"}} />
              <View
                style={{
                  flex: 1,
                  height: 2.5,
                  borderRadius: 1.5,
                  backgroundColor: "rgba(255,255,255,0.28)",
                  overflow: "hidden",
                }}
              >
                <View style={{width: "42%", height: "100%", backgroundColor: colors.accent}} />
              </View>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 9,
                  lineHeight: 11,
                  minWidth: 28,
                  textAlign: "right",
                  includeFontPadding: false,
                  color: "rgba(255,255,255,0.8)",
                  fontVariant: ["tabular-nums"],
                }}
              >
                04:18
              </Text>
            </View>

            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: boxLeft,
                top: boxTop,
                width: boxWidth,
                height: explicitBoxHeight,
                borderRadius: Math.max(4, 12 * scale),
                backgroundColor:
                  styleConfig.boxOpacity > 0
                    ? hexToRgba(styleConfig.boxColor, styleConfig.boxOpacity)
                    : "transparent",
                borderWidth: styleConfig.boxOpacity <= 0.02 ? 1 : 0,
                borderColor: "rgba(255,255,255,0.25)",
                paddingHorizontal: padH,
                paddingVertical: padV,
                justifyContent: "flex-end",
                overflow: "hidden",
              }}
            >
              {displayedLines.map((line, index) => (
                <PreviewCaptionLine
                  key={`${index}-${line}`}
                  text={line}
                  fontSize={scaledFontSize}
                  lineHeight={scaledLineHeight}
                  textColor={styleConfig.textColor}
                  textOpacity={styleConfig.textOpacity}
                  textOutline={styleConfig.textOutline}
                  textShadow={styleConfig.textShadow}
                />
              ))}
            </View>
          </Pressable>
          <Text
            style={[
              typeScale.micro,
              {color: colors.onSurfaceVariant, marginTop: spacing.xs},
            ]}
          >
            Tap preview to cycle Japanese sample
          </Text>
        </View>
      </View>
    </View>
  );
}

function SliderRow({
  title,
  value,
  min,
  max,
  step,
  formatValue,
  onChange,
  onCommit,
  hint,
}: {
  title: string;
  value: number;
  min: number;
  max: number;
  step: number;
  formatValue: (val: number) => string;
  onChange: (val: number) => void;
  onCommit: (val: number) => void;
  hint?: string;
}) {
  const {colors} = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const trackWidthRef = useRef(0);
  trackWidthRef.current = trackWidth;
  const grantXRef = useRef(0);
  const latestValRef = useRef(value);
  latestValRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const snapValue = useCallback(
    (rawRatio: number) => {
      const clampedRatio = clamp(rawRatio, 0, 1);
      const raw = min + clampedRatio * (max - min);
      const stepped = Math.round((raw - min) / step) * step + min;
      const decimals = step < 1 ? 2 : 0;
      return Number(clamp(stepped, min, max).toFixed(decimals));
    },
    [min, max, step],
  );
  const snapRef = useRef(snapValue);
  snapRef.current = snapValue;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const width = trackWidthRef.current;
          if (width <= 0) return;
          const x = evt.nativeEvent.locationX;
          grantXRef.current = x;
          const next = snapRef.current(x / width);
          latestValRef.current = next;
          onChangeRef.current(next);
        },
        onPanResponderMove: (_evt, gestureState) => {
          const width = trackWidthRef.current;
          if (width <= 0) return;
          const x = grantXRef.current + gestureState.dx;
          const next = snapRef.current(x / width);
          if (next !== latestValRef.current) {
            latestValRef.current = next;
            onChangeRef.current(next);
          }
        },
        onPanResponderRelease: () => {
          void GatenHaptics.play("tick").catch(() => {});
          onCommitRef.current(latestValRef.current);
        },
        onPanResponderTerminate: () => {
          onCommitRef.current(latestValRef.current);
        },
      }),
    [],
  );

  const ratio = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;

  const stepBy = (delta: number) => {
    const decimals = step < 1 ? 2 : 0;
    const next = Number(clamp(value + delta, min, max).toFixed(decimals));
    if (next === value) return;
    void GatenHaptics.play("tick").catch(() => {});
    onChange(next);
    onCommit(next);
  };

  return (
    <View style={{paddingVertical: spacing.m}}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: spacing.m,
        }}
      >
        <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>{title}</Text>
        <Text
          style={[
            typeScale.labelMedium,
            {color: colors.onSurfaceVariant, fontVariant: ["tabular-nums"]},
          ]}
        >
          {formatValue(value)}
        </Text>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.s,
          marginTop: spacing.s,
        }}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${title}`}
          disabled={value <= min}
          onPress={() => stepBy(-step)}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.outlineVariant,
            alignItems: "center",
            justifyContent: "center",
            opacity: value <= min ? 0.4 : 1,
          }}
        >
          <Icon name="remove" size={18} color={colors.onSurface} />
        </PressableScale>

        <View
          {...panResponder.panHandlers}
          onLayout={(event) => {
            const w = event.nativeEvent.layout.width;
            setTrackWidth((prev) => (prev === w ? prev : w));
          }}
          style={{
            flex: 1,
            height: 36,
            justifyContent: "center",
          }}
        >
          <View
            pointerEvents="none"
            style={{
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.outlineVariant,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: `${ratio * 100}%`,
                height: 4,
                backgroundColor: colors.accent,
              }}
            />
          </View>
          {trackWidth > 0 && (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: clamp(ratio * trackWidth - 10, 0, Math.max(0, trackWidth - 20)),
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: colors.accent,
                borderWidth: 2,
                borderColor: colors.surface,
              }}
            />
          )}
        </View>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Increase ${title}`}
          disabled={value >= max}
          onPress={() => stepBy(step)}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.outlineVariant,
            alignItems: "center",
            justifyContent: "center",
            opacity: value >= max ? 0.4 : 1,
          }}
        >
          <Icon name="add" size={18} color={colors.onSurface} />
        </PressableScale>
      </View>

      {hint != null && (
        <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant, marginTop: spacing.xs}]}>
          {hint}
        </Text>
      )}
    </View>
  );
}

function ColorSwatchRow({
  title,
  swatches,
  selectedHex,
  onSelectHex,
  onOpenCustom,
}: {
  title: string;
  swatches: Array<{label: string; hex: string}>;
  selectedHex: string;
  onSelectHex: (hex: string) => void;
  onOpenCustom: () => void;
}) {
  const {colors} = useTheme();
  const normalizedSelected = selectedHex.toUpperCase();
  const matchesCurated = swatches.some((s) => s.hex.toUpperCase() === normalizedSelected);
  return (
    <View style={{paddingVertical: spacing.m}}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: spacing.m,
        }}
      >
        <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>{title}</Text>
        <Text
          style={[
            typeScale.labelMedium,
            {color: colors.onSurfaceVariant, fontVariant: ["tabular-nums"]},
          ]}
        >
          {normalizedSelected}
        </Text>
      </View>
      <View style={{flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.s}}>
        {swatches.map((swatch) => {
          const selected = swatch.hex.toUpperCase() === normalizedSelected;
          return (
            <PressableScale
              key={swatch.hex}
              accessibilityRole="radio"
              accessibilityLabel={`${title} ${swatch.label}`}
              accessibilityState={{selected}}
              onPress={() => {
                if (selected) return;
                void GatenHaptics.play("tick").catch(() => {});
                onSelectHex(swatch.hex);
              }}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                borderWidth: selected ? 2 : 0,
                borderColor: colors.onSurface,
                padding: 4,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: "100%",
                  height: "100%",
                  borderRadius: 16,
                  backgroundColor: swatch.hex,
                  borderWidth: 1,
                  borderColor: isLightHex(swatch.hex) ? colors.outlineVariant : "rgba(255,255,255,0.18)",
                }}
              />
            </PressableScale>
          );
        })}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Custom ${title}`}
          onPress={onOpenCustom}
          style={{
            minHeight: 38,
            paddingHorizontal: spacing.m,
            borderRadius: shape.button,
            borderWidth: 1,
            borderColor: !matchesCurated ? colors.accent : colors.outlineVariant,
            backgroundColor: !matchesCurated ? colors.accentSubtle : colors.surface,
            flexDirection: "row",
            alignItems: "center",
            gap: spacing.xs,
          }}
        >
          {!matchesCurated && (
            <View
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: normalizedSelected,
                borderWidth: 1,
                borderColor: colors.outlineVariant,
              }}
            />
          )}
          <Text
            style={[
              typeScale.labelMedium,
              {color: !matchesCurated ? colors.onPrimaryContainer : colors.onSurface},
            ]}
          >
            Custom
          </Text>
        </PressableScale>
      </View>
    </View>
  );
}

function CustomColorDialog({
  title,
  initialHex,
  onCancel,
  onApply,
}: {
  title: string;
  initialHex: string;
  onCancel: () => void;
  onApply: (hex: string) => void;
}) {
  const {colors} = useTheme();
  const [draft, setDraft] = useState(initialHex.toUpperCase());
  const validHex = normalizeHex(draft);

  return (
    <DialogShell
      title={title}
      onDismiss={onCancel}
      actions={
        <View style={{flexDirection: "row", gap: spacing.s}}>
          <Button variant="text" label="Cancel" onPress={onCancel} />
          <Button
            label="Apply"
            disabled={validHex == null}
            onPress={() => {
              if (validHex != null) onApply(validHex);
            }}
          />
        </View>
      }
    >
      <View style={{gap: spacing.m}}>
        <View style={{flexDirection: "row", alignItems: "center", gap: spacing.m}}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: validHex ?? colors.surfaceVariant,
              borderWidth: 1,
              borderColor: colors.outlineVariant,
            }}
          />
          <View style={{flex: 1}}>
            <TextField
              value={draft}
              onChangeText={setDraft}
              placeholder="#FFFFFF"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              accessibilityLabel={`${title} hex value`}
            />
          </View>
        </View>
        {validHex == null && (
          <Text style={[typeScale.bodySmall, {color: colors.error}]}>
            Enter a 6-digit hex color like #101114.
          </Text>
        )}
      </View>
    </DialogShell>
  );
}

function SpeechModeRow({
  title,
  summary,
  summaryLive = false,
  summaryTone = "neutral",
  status,
  badge,
  selected,
  disabled,
  onPress,
}: {
  title: string;
  summary: string;
  summaryLive?: boolean;
  summaryTone?: "neutral" | "error";
  status?: string | null;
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
          style={[
            typeScale.bodySmall,
            {
              color: summaryTone === "error" ? colors.error : colors.onSurfaceVariant,
              marginTop: spacing.xs,
            },
          ]}
        >
          {summary}
        </Text>
        {status != null && (
          <Text
            style={[
              typeScale.labelMedium,
              {color: colors.onSurfaceVariant, marginTop: spacing.xs},
            ]}
          >
            {status}
          </Text>
        )}
      </View>
      {selected && <Icon name="check" size={20} color={colors.accent} />}
    </PressableScale>
  );
}

export function CaptionSettingsScreen({onClose}: {onClose: () => void}) {
  const {colors} = useTheme();
  const {request: requestLookupMode, dialog: lookupDialog} = useLookupModeRequest();
  const [settings, setSettings] = useState<CaptionSettingsPayload>(
    GatenCaptions.DEFAULT_CAPTION_SETTINGS,
  );
  const [previewOrientation, setPreviewOrientation] =
    useState<PreviewOrientation>("landscape");
  const [draftStyle, setDraftStyle] = useState<CaptionStylePayload | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressLike | null>(null);
  const [confirmingDownload, setConfirmingDownload] = useState(false);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [savingEngine, setSavingEngine] = useState(false);
  const [togglingSession, setTogglingSession] = useState(false);
  const [customColorTarget, setCustomColorTarget] = useState<"textColor" | "boxColor" | null>(
    null,
  );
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
        if (seq === readSeq.current && mounted.current) {
          setSettings(next);
        }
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
      unsubState();
      unsubProgress();
    };
  }, [refresh]);

  const isDownloading = downloadRequested || settings.speechPackDownloading;

  useEffect(() => {
    if (!isDownloading) return;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [isDownloading, refresh]);

  const effectiveStyle = draftStyle ?? settings.style;
  const activeLayout: CaptionBoxLayoutPayload =
    previewOrientation === "landscape"
      ? effectiveStyle.landscapeLayout
      : effectiveStyle.portraitLayout;

  const commitStylePatch = useCallback(
    (patch: Partial<CaptionStylePayload>) => {
      readSeq.current += 1;
      setDraftStyle(null);
      setSettings((prev) => ({...prev, style: {...prev.style, ...patch}}));
      void GatenCaptions.updateCaptionStyle(patch)
        .then((next) => {
          if (mounted.current) setSettings(next);
        })
        .catch(() => {
          void GatenPlatform.toast("Could not save caption style.");
          refresh();
        });
    },
    [refresh],
  );

  const previewLayoutChange = useCallback(
    (patch: Partial<CaptionBoxLayoutPayload>) => {
      setDraftStyle((prevDraft) => {
        const base = prevDraft ?? settings.style;
        const key = previewOrientation === "landscape" ? "landscapeLayout" : "portraitLayout";
        return {
          ...base,
          [key]: {...base[key], ...patch},
        };
      });
    },
    [previewOrientation, settings.style],
  );

  const commitLayoutPatch = useCallback(
    (patch: Partial<CaptionBoxLayoutPayload>) => {
      const key = previewOrientation === "landscape" ? "landscapeLayout" : "portraitLayout";
      const baseLayout =
        previewOrientation === "landscape"
          ? settings.style.landscapeLayout
          : settings.style.portraitLayout;
      commitStylePatch({[key]: {...baseLayout, ...patch}});
    },
    [commitStylePatch, previewOrientation, settings.style],
  );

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

  const startEnhancedDownload = () => {
    if (!mounted.current || isDownloading) return;
    setDownloadRequested(true);
    setDownloadProgress({
      phase: "downloading",
      bytesDone: settings.speechPackDownloadBytes,
      bytesTotal:
        settings.speechPackTotalBytes > 0
          ? settings.speechPackTotalBytes
          : settings.speechPackApproxBytes,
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
        if (mounted.current) {
          setDownloadRequested(false);
        }
      });
  };

  const handleEnhancedPress = () => {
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
    const action = isSessionActive
      ? GatenCaptions.stopCaptions()
      : GatenCaptions.startCaptions();
    void action
      .then(() => refresh())
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not toggle live captions.";
        void GatenPlatform.toast(message);
      })
      .finally(() => {
        if (mounted.current) setTogglingSession(false);
      });
  };

  const handleResetLayout = () => {
    void GatenHaptics.play("tick").catch(() => {});
    setDraftStyle(null);
    void GatenCaptions.resetCaptionLayout()
      .then((next) => {
        if (mounted.current) setSettings(next);
        void GatenPlatform.toast("Caption position and size reset.");
      })
      .catch(() => {
        void GatenPlatform.toast("Could not reset caption layout.");
      });
  };

  const handleRequestTile = () => {
    void GatenCaptions.requestAddCaptionTile()
      .then((result) => {
        if (result === "added") {
          setSettings((prev) => ({...prev, tileAdded: true}));
          void GatenPlatform.toast("Quick Settings tile added.");
        } else if (result === "already_added") {
          setSettings((prev) => ({...prev, tileAdded: true}));
          void GatenPlatform.toast("Quick Settings tile is already added.");
        } else if (result === "declined") {
          void GatenPlatform.toast("Quick Settings tile was not added.");
        } else {
          void GatenPlatform.toast("Add the Live Captions tile from your Quick Settings editor.");
        }
      })
      .catch(() => {
        void GatenPlatform.toast("Could not request Quick Settings tile.");
      });
  };

  const speechBytes =
    settings.speechPackTotalBytes > 0
      ? settings.speechPackTotalBytes
      : settings.speechPackApproxBytes;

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
        ? ENHANCED_SPEECH_UNAVAILABLE
        : speechModeSummary("enhanced");

  const enhancedStatus = speechReadyLine(
    "enhanced",
    settings.speechPackInstalled,
    isDownloading,
  );

  const showOpacityHint =
    effectiveStyle.boxOpacity < 0.35 &&
    effectiveStyle.textOutline === "none" &&
    !effectiveStyle.textShadow;

  const activeHeightDisplay = activeLayout.heightDp === 0 ? 50 : clamp(activeLayout.heightDp, 60, 360);

  return (
    <>
      <SettingsPageScaffold
        title="Live captions"
        onClose={onClose}
        help={SPEECH_HELP_PARAGRAPHS}
        stickyTop={
          <LivePreviewStage
            styleConfig={effectiveStyle}
            orientation={previewOrientation}
            onOrientationChange={setPreviewOrientation}
          />
        }
      >
        <View style={{marginTop: spacing.m, gap: spacing.m}}>
          {!settings.accessibilityEnabled && (
            <Notice
              icon="shield"
              title="Accessibility access needed"
              body="Enable Gaten in Accessibility Settings to display live captions over other apps."
              action={{label: "Turn on", onPress: requestLookupMode}}
            />
          )}

          <View style={{gap: spacing.s}}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <View style={{flexDirection: "row", alignItems: "center", gap: spacing.s}}>
                <StatusDot
                  tone={
                    settings.sessionState === "listening" || settings.sessionState === "starting"
                      ? "connected"
                      : settings.sessionState === "error"
                        ? "warning"
                        : "neutral"
                  }
                />
                <Text style={[typeScale.labelMedium, {color: colors.onSurfaceVariant}]}>
                  {sessionStateLabel(settings.sessionState)}
                  {settings.sessionState === "listening" && settings.silenceDetected
                    ? " · Waiting for audio"
                    : ""}
                </Text>
              </View>
              <Text style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                {settings.activeEngine === "enhanced" ? ENHANCED_SPEECH_NAME : STANDARD_SPEECH_NAME}
              </Text>
            </View>

            <Button
              variant={isSessionActive ? "outlined" : "filled"}
              label={isSessionActive ? "Stop live captions" : "Start live captions"}
              leading={(ink) => (
                <Icon
                  name={isSessionActive ? "stop" : "play_arrow"}
                  size={20}
                  color={ink}
                />
              )}
              disabled={togglingSession}
              onPress={handleToggleSession}
              fullWidth
            />

            {settings.errorMessage != null && settings.errorMessage !== "" && (
              <Text style={[typeScale.bodySmall, {color: colors.error}]}>
                {settings.errorMessage}
              </Text>
            )}
          </View>
        </View>

        <SettingsGroup title="Audio source" style={{marginTop: spacing.xl}}>
          <View style={{paddingVertical: spacing.m, gap: spacing.s}}>
            <PillToggleGroup<AudioSource>
              value={settings.audioSource}
              onSelect={selectAudioSource}
              options={[
                {value: "device", label: "Device audio"},
                {value: "mic", label: "Microphone"},
              ]}
            />
            <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
              {settings.audioSource === "device"
                ? "Captures app playback directly, such as Firefox or YouTube."
                : "Listens via phone microphone for apps that block internal audio capture."}
            </Text>
          </View>
        </SettingsGroup>

        <SettingsGroup title="Speech recognition" style={{marginTop: spacing.xl}}>
          <SpeechModeRow
            title={STANDARD_SPEECH_NAME}
            summary={speechModeSummary("standard")}
            selected={settings.speechMode === "standard"}
            disabled={savingEngine}
            onPress={() => selectSpeechMode("standard")}
          />
          <View>
            <SpeechModeRow
              title={ENHANCED_SPEECH_NAME}
              badge="Recommended"
              summary={enhancedSummary}
              summaryLive={activeProgress != null}
              summaryTone={
                !settings.speechPackInstalled && !settings.canDownloadSpeechPack
                  ? "error"
                  : "neutral"
              }
              status={enhancedStatus}
              selected={settings.speechMode === "enhanced"}
              disabled={savingEngine}
              onPress={handleEnhancedPress}
            />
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
                    {
                      color: colors.onSurfaceVariant,
                      marginStart: 24 + spacing.m,
                      marginBottom: spacing.m,
                    },
                  ]}
                >
                  {ENHANCED_SPEECH_FALLBACK_NOTE}
                </Text>
              )}
          </View>
        </SettingsGroup>

        <SettingsGroup title="Presets" style={{marginTop: spacing.xl}}>
          <View style={{paddingVertical: spacing.m, gap: spacing.s}}>
            <View style={{flexDirection: "row", flexWrap: "wrap", gap: spacing.s}}>
              {STYLE_PRESETS.map((preset) => {
                const active =
                  effectiveStyle.boxColor.toUpperCase() ===
                    preset.patch.boxColor?.toUpperCase() &&
                  effectiveStyle.textColor.toUpperCase() ===
                    preset.patch.textColor?.toUpperCase() &&
                  effectiveStyle.textOutline === preset.patch.textOutline &&
                  Math.abs(effectiveStyle.boxOpacity - (preset.patch.boxOpacity ?? 0)) < 0.03;
                return (
                  <PressableScale
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Apply ${preset.label} preset`}
                    onPress={() => {
                      void GatenHaptics.play("tick").catch(() => {});
                      commitStylePatch(preset.patch);
                    }}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: spacing.m,
                      borderRadius: shape.button,
                      borderWidth: 1,
                      borderColor: active ? colors.accent : colors.outlineVariant,
                      backgroundColor: active ? colors.accentSubtle : colors.surface,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: spacing.s,
                    }}
                  >
                    <View
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: preset.patch.boxColor,
                        borderWidth: 2,
                        borderColor: preset.patch.textColor,
                      }}
                    />
                    <Text
                      style={[
                        typeScale.labelMedium,
                        {color: active ? colors.onPrimaryContainer : colors.onSurface},
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        </SettingsGroup>

        <SettingsGroup title="Text & layout" style={{marginTop: spacing.xl}}>
          <SliderRow
            title="Text size"
            value={effectiveStyle.fontSizeSp}
            min={12}
            max={36}
            step={1}
            formatValue={(v) => `${v} sp`}
            onChange={(fontSizeSp) =>
              setDraftStyle((prev) => ({...(prev ?? settings.style), fontSizeSp}))
            }
            onCommit={(fontSizeSp) => commitStylePatch({fontSizeSp})}
          />

          <View style={{paddingVertical: spacing.m, gap: spacing.s}}>
            <SectionLabel style={{color: colors.onSurface, fontSize: 15}}>Max lines</SectionLabel>
            <PillToggleGroup<number>
              value={effectiveStyle.maxLines}
              onSelect={(maxLines) => commitStylePatch({maxLines})}
              options={[
                {value: 1, label: "1 line"},
                {value: 2, label: "2 lines"},
                {value: 3, label: "3 lines"},
                {value: 4, label: "4 lines"},
              ]}
            />
          </View>

          <SliderRow
            title={`Box width (${previewOrientation === "landscape" ? "Landscape" : "Portrait"})`}
            value={activeLayout.widthRatio}
            min={0.35}
            max={1}
            step={0.05}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(widthRatio) => previewLayoutChange({widthRatio})}
            onCommit={(widthRatio) => commitLayoutPatch({widthRatio})}
          />

          <SliderRow
            title={`Box height (${previewOrientation === "landscape" ? "Landscape" : "Portrait"})`}
            value={activeHeightDisplay}
            min={50}
            max={360}
            step={10}
            formatValue={(v) => (v <= 50 ? "Auto" : `${v} dp`)}
            onChange={(v) => previewLayoutChange({heightDp: v <= 50 ? 0 : v})}
            onCommit={(v) => commitLayoutPatch({heightDp: v <= 50 ? 0 : v})}
          />
        </SettingsGroup>

        <SettingsGroup title="Colors & legibility" style={{marginTop: spacing.xl}}>
          <ColorSwatchRow
            title="Text color"
            swatches={TEXT_COLOR_SWATCHES}
            selectedHex={effectiveStyle.textColor}
            onSelectHex={(textColor) => commitStylePatch({textColor})}
            onOpenCustom={() => setCustomColorTarget("textColor")}
          />

          <SliderRow
            title="Text opacity"
            value={effectiveStyle.textOpacity}
            min={0.5}
            max={1}
            step={0.05}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(textOpacity) =>
              setDraftStyle((prev) => ({...(prev ?? settings.style), textOpacity}))
            }
            onCommit={(textOpacity) => commitStylePatch({textOpacity})}
          />

          <ColorSwatchRow
            title="Box color"
            swatches={BOX_COLOR_SWATCHES}
            selectedHex={effectiveStyle.boxColor}
            onSelectHex={(boxColor) => commitStylePatch({boxColor})}
            onOpenCustom={() => setCustomColorTarget("boxColor")}
          />

          <SliderRow
            title="Box opacity"
            value={effectiveStyle.boxOpacity}
            min={0}
            max={1}
            step={0.05}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(boxOpacity) =>
              setDraftStyle((prev) => ({...(prev ?? settings.style), boxOpacity}))
            }
            onCommit={(boxOpacity) => commitStylePatch({boxOpacity})}
            hint={
              showOpacityHint
                ? "Low box opacity reads best with a text outline or drop shadow enabled."
                : undefined
            }
          />

          <View style={{paddingVertical: spacing.m, gap: spacing.s}}>
            <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>Text outline</Text>
            <PillToggleGroup<TextOutline>
              value={effectiveStyle.textOutline}
              onSelect={(textOutline) => commitStylePatch({textOutline})}
              options={[
                {value: "none", label: "Off"},
                {value: "thin", label: "Thin"},
                {value: "thick", label: "Thick"},
              ]}
            />
          </View>

          <SwitchRow
            icon="palette"
            title="Drop shadow"
            summary="Soft dark shadow behind caption letters"
            value={effectiveStyle.textShadow}
            onValueChange={(textShadow) => commitStylePatch({textShadow})}
          />
        </SettingsGroup>

        <SettingsGroup title="Overlay controls" style={{marginTop: spacing.xl}}>
          <SwitchRow
            icon="lock"
            title="Show lock button when locked"
            summary="Keep a subtle unlock pill visible when the box is locked"
            value={effectiveStyle.showLockPill}
            onValueChange={(showLockPill) => commitStylePatch({showLockPill})}
          />
          <SettingsRow
            icon="refresh"
            title="Reset position & size"
            summary="Restore default portrait and landscape box placement"
            onPress={handleResetLayout}
          />
          <SettingsRow
            icon="widgets"
            title="Add Quick Settings tile"
            summary="Toggle live captions from Android Quick Settings"
            value={settings.tileAdded ? "Added" : "Add"}
            onPress={handleRequestTile}
          />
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

      {customColorTarget != null && (
        <CustomColorDialog
          title={customColorTarget === "textColor" ? "Custom text color" : "Custom box color"}
          initialHex={
            customColorTarget === "textColor"
              ? effectiveStyle.textColor
              : effectiveStyle.boxColor
          }
          onCancel={() => setCustomColorTarget(null)}
          onApply={(hex) => {
            const key = customColorTarget;
            setCustomColorTarget(null);
            commitStylePatch({[key]: hex});
          }}
        />
      )}
    </>
  );
}
