/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import React, {useState} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import Animated, {useAnimatedStyle, useReducedMotion, withTiming} from "react-native-reanimated";
import * as GatenHaptics from "../native/GatenHaptics";
import {useTheme} from "./theme";
import {MOVE_MS, PAGE_EASING_REANIMATED, shape, spacing, typeScale} from "./tokens";

/** A few choices of which one is always on; the mark slides to the one just chosen. */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onSelect,
  accessibilityLabel,
}: {
  options: Array<{value: T; label: string; accessibilityLabel?: string}>;
  value: T;
  onSelect: (next: T) => void;
  accessibilityLabel: string;
}): React.JSX.Element {
  const {colors} = useTheme();
  const reducedMotion = useReducedMotion();
  const [slots, setSlots] = useState<Record<string, {x: number; width: number}>>({});
  const slot = slots[String(value)];
  const x = slot?.x ?? 0;
  const width = slot?.width ?? 0;
  const mark = useAnimatedStyle(() => {
    const timing = {duration: reducedMotion ? 0 : MOVE_MS, easing: PAGE_EASING_REANIMATED};
    return {transform: [{translateX: withTiming(x, timing)}], width: withTiming(width, timing)};
  }, [x, width, reducedMotion]);
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, {backgroundColor: colors.bottom}]}
    >
      {slot != null && <Animated.View style={[styles.mark, {backgroundColor: colors.accent}, mark]} />}
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{selected}}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            hitSlop={{top: 8, bottom: 8}}
            onLayout={(event) => {
              const {x: left, width: wide} = event.nativeEvent.layout;
              setSlots((prev) => ({...prev, [String(option.value)]: {x: left, width: wide}}));
            }}
            onPress={() => {
              if (selected) return;
              void GatenHaptics.play("tick").catch(() => {});
              onSelect(option.value);
            }}
            style={styles.option}
          >
            <Text style={[typeScale.labelMedium, {color: selected ? colors.onPrimary : colors.onSurfaceVariant}]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {flexDirection: "row", borderRadius: shape.button, padding: 3},
  mark: {position: "absolute", left: 0, top: 3, bottom: 3, borderRadius: shape.button - 3},
  option: {minHeight: 32, minWidth: 44, paddingHorizontal: spacing.m, alignItems: "center", justifyContent: "center"},
});
