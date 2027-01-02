/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import React, {useEffect} from "react";
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOutUp,
  LinearTransition,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, {Circle, Path, Rect} from "react-native-svg";
import {PressableScale} from "../PressableScale";
import {BusySpinner} from "../review/review-ui";
import {useTheme} from "../theme";
import {MOVE_MS, shape, spacing, typeScale} from "../tokens";
import type {AnkiExport, ExportContext, ExportEntry, ExportState} from "./useAnkiExport";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const MOVE = {duration: MOVE_MS, easing: EASE_OUT};

export type AnkiButtonPhase = "idle" | "busy" | "celebrating" | "done" | "disabled";

export function resolveAnkiButtonPhase(
  exportState: ExportState,
  anki: AnkiExport,
  entryId: number,
  deckSaving = false,
): AnkiButtonPhase {
  if (
    exportState.kind === "busy" ||
    exportState.kind === "checking" ||
    exportState.kind === "removing" ||
    deckSaving
  ) {
    return "busy";
  }
  if (anki.celebrating === entryId) {
    return "celebrating";
  }
  if (exportState.kind === "done") {
    return "done";
  }
  if (anki.ankiStatus !== "ready" || anki.ankiSettings.validationError != null) {
    return "disabled";
  }
  return "idle";
}

/**
 * Custom stacked flashcard icon for Anki actions: an Anki-inspired 4-point star while adding, and
 * a crisp checkmark on the same card geometry once saved.
 */
export function AnkiCardIcon({
  variant,
  size = 18,
  color,
}: {
  variant: "add" | "done";
  size?: number;
  color: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7.5 4.25H16.75C17.8546 4.25 18.75 5.14543 18.75 6.25V7.25"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        opacity={0.55}
      />
      <Rect
        x={4.25}
        y={7.25}
        width={15.5}
        height={12.5}
        rx={2.75}
        stroke={color}
        strokeWidth={1.85}
      />
      {variant === "add" ? (
        <Path
          d="M12 10.1L12.92 12.58L15.4 13.5L12.92 14.42L12 16.9L11.08 14.42L8.6 13.5L11.08 12.58L12 10.1Z"
          fill={color}
        />
      ) : (
        <Path
          d="M9.2 13.65L11.15 15.55L15 11.65"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </Svg>
  );
}

/** Custom sliders icon for the Anki card customizer action. */
export function CustomizeSlidersIcon({size = 18, color}: {size?: number; color: string}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4.5 8H9.5M14.5 8H19.5" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
      <Circle cx={12} cy={8} r={2.25} stroke={color} strokeWidth={1.85} />
      <Path d="M4.5 16H12.5M17.5 16H19.5" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
      <Circle cx={15} cy={16} r={2.25} stroke={color} strokeWidth={1.85} />
    </Svg>
  );
}

function toneFor(phase: AnkiButtonPhase): number {
  if (phase === "celebrating") return 1;
  if (phase === "done") return 2;
  if (phase === "disabled") return 3;
  return 0;
}

/**
 * Compact header pill for quick one-tap export to Anki. Morphs fill colour and rolls its icon and
 * label vertically across idle, busy, celebrating, and saved states.
 */
export function AnkiHeaderActionButton({
  entry,
  anki,
  exportState,
  sentenceContext,
  compact = false,
}: {
  entry: ExportEntry;
  anki: AnkiExport;
  exportState: ExportState;
  sentenceContext?: ExportContext;
  compact?: boolean;
}) {
  const {colors, dark} = useTheme();
  const reduced = useReducedMotion();
  const phase = resolveAnkiButtonPhase(exportState, anki, entry.id);
  const tone = useSharedValue(toneFor(phase));

  useEffect(() => {
    const next = toneFor(phase);
    tone.value = reduced ? next : withTiming(next, MOVE);
  }, [phase, reduced, tone]);

  const fillStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      tone.value,
      [0, 1, 2, 3],
      [colors.actionPrimary, colors.success, colors.actionSecondary, colors.disabled],
    ),
  }));

  const ink =
    phase === "done"
      ? colors.onActionSecondary
      : phase === "celebrating"
        ? dark
          ? colors.background
          : "#FFFFFF"
        : phase === "disabled"
          ? colors.onDisabled
          : colors.onActionPrimary;

  const interactive = phase === "idle";
  const label =
    phase === "busy"
      ? "Adding…"
      : phase === "celebrating"
        ? "Added"
        : phase === "done"
          ? "In Anki"
          : "Add to Anki";

  const entering = reduced ? undefined : FadeInDown.duration(180).easing(EASE_OUT);
  const exiting = reduced ? undefined : FadeOutUp.duration(110);
  const layoutAnim = reduced ? undefined : LinearTransition.duration(220).easing(EASE_OUT);

  if (anki.ankiStatus !== "ready") return null;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !interactive, busy: phase === "busy"}}
      disabled={!interactive}
      onPress={() => void anki.addToAnki(entry, sentenceContext)}
      style={styles.headerHit}
    >
      <Animated.View
        layout={layoutAnim}
        style={[
          styles.headerPill,
          compact && styles.headerPillCompact,
          fillStyle,
        ]}
      >
        <View style={styles.headerSlot}>
          <Animated.View key={phase} entering={entering} exiting={exiting} style={styles.row}>
            {phase === "busy" ? (
              <BusySpinner size={15} color={ink} />
            ) : (
              <AnkiCardIcon
                variant={phase === "done" || phase === "celebrating" ? "done" : "add"}
                size={17}
                color={ink}
              />
            )}
            <Text numberOfLines={1} style={[typeScale.labelMedium, {color: ink}]}>
              {label}
            </Text>
          </Animated.View>
        </View>
      </Animated.View>
    </PressableScale>
  );
}

/**
 * Full-size primary Add to Anki button used at the foot of Word details and the lookup sheet,
 * sharing the same card-star icon and vertical roll transition as the header pill.
 */
export function AnkiPrimaryActionButton({
  phase,
  fullWidth = false,
  onPress,
  style,
}: {
  phase: AnkiButtonPhase;
  fullWidth?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const {colors, dark} = useTheme();
  const reduced = useReducedMotion();
  const tone = useSharedValue(toneFor(phase));

  useEffect(() => {
    const next = toneFor(phase);
    tone.value = reduced ? next : withTiming(next, MOVE);
  }, [phase, reduced, tone]);

  const fillStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      tone.value,
      [0, 1, 2, 3],
      [colors.actionPrimary, colors.success, colors.actionSecondary, colors.disabled],
    ),
  }));

  const ink =
    phase === "done"
      ? colors.onActionSecondary
      : phase === "celebrating"
        ? dark
          ? colors.background
          : "#FFFFFF"
        : phase === "disabled"
          ? colors.onDisabled
          : colors.onActionPrimary;

  const interactive = phase === "idle";
  const label =
    phase === "busy"
      ? "Adding…"
      : phase === "celebrating"
        ? "Added"
        : phase === "done"
          ? "In Anki"
          : "Add to Anki";

  const entering = reduced ? undefined : FadeInDown.duration(180).easing(EASE_OUT);
  const exiting = reduced ? undefined : FadeOutUp.duration(110);

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !interactive, busy: phase === "busy"}}
      disabled={!interactive}
      onPress={onPress}
      style={[fullWidth && styles.fullWidth, style]}
    >
      <Animated.View style={[styles.primaryButton, fillStyle]}>
        <View style={styles.primarySlot}>
          <Animated.View key={phase} entering={entering} exiting={exiting} style={styles.row}>
            {phase === "busy" ? (
              <BusySpinner size={18} color={ink} />
            ) : (
              <AnkiCardIcon
                variant={phase === "done" || phase === "celebrating" ? "done" : "add"}
                size={19}
                color={ink}
              />
            )}
            <Text numberOfLines={1} style={[typeScale.labelLarge, {color: ink}]}>
              {label}
            </Text>
          </Animated.View>
        </View>
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  headerHit: {
    minHeight: 48,
    justifyContent: "center",
  },
  headerPill: {
    height: 36,
    borderRadius: 999,
    paddingHorizontal: spacing.m,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  headerPillCompact: {
    height: 34,
    paddingHorizontal: 11,
  },
  headerSlot: {
    height: 20,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  fullWidth: {
    alignSelf: "stretch",
  },
  primaryButton: {
    minHeight: 52,
    borderRadius: shape.button,
    paddingVertical: spacing.m,
    paddingHorizontal: spacing.xl,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  primarySlot: {
    height: 22,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
});
