/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Shared Ink press feedback: the control sinks a few pixels under the finger and settles back on
 * release, with a tick from the phone and a visible keyboard focus ring.
 */
import React, {useState} from "react";
import {
  Pressable,
  type PressableProps,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
import * as GatenHaptics from "../native/GatenHaptics";
import {PAGE_EASING_REANIMATED, PRESS_EASING_REANIMATED} from "./tokens";
import {useTheme} from "./theme";

const PRESSED_OPACITY = 0.8;
/** Down at once, back softly: the finger is answered first and the eye follows the return. */
const PRESS_IN_MS = 90;
const PRESS_OUT_MS = 240;
/** How far the held edges draw in, so a wide row and a small button sink by the same amount. */
const PRESS_DEPTH = 4;
/** The most a control may shrink: an icon button would lose too much of its glyph to the depth alone. */
const MIN_PRESSED_SCALE = 0.92;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** A control that eases its fill from [from] to [to] while held. */
export interface PressScale {
  /** The resting fill, so the colour eases back to it on release. */
  from: string;
  /** The fill while held. */
  to: string;
}

/** How much of a fill's own ink a held control lays back over it: Material's pressed state layer. */
const HELD_LAYER = 0.14;

/**
 * The tone a fill takes while it is held: [fill] with [ink] laid over it at the state layer's own
 * weight. The theme hands out opaque `#RRGGBB`, and reanimated eases colours, not `rgba` blends, so
 * the pressed fill is resolved here rather than animated from a translucent overlay.
 */
export function heldTone(fill: string, ink: string): string {
  const from = hexChannels(fill);
  const over = hexChannels(ink);
  if (from === null || over === null) {
    return fill;
  }
  const blend = (a: number, b: number) => Math.round(a + (b - a) * HELD_LAYER);
  return `#${[
    blend(from[0], over[0]),
    blend(from[1], over[1]),
    blend(from[2], over[2]),
  ]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** [color] as its three 8-bit channels, or null when it is not the theme's opaque hex. */
function hexChannels(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (match === null) {
    return null;
  }
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

interface PressableScaleProps extends Omit<PressableProps, "style"> {
  style?: StyleProp<ViewStyle>;
  /** Draw the accent focus ring; off for controls whose platform focus highlight is unwanted. */
  showFocusRing?: boolean;
  /** Ease the fill as well while held. */
  pressScale?: PressScale;
}

export function PressableScale({
  style,
  children,
  showFocusRing = true,
  pressScale,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  onLayout,
  onFocus,
  onBlur,
  ...rest
}: PressableScaleProps) {
  const {colors} = useTheme();
  const [focused, setFocused] = useState(false);
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const width = useSharedValue(0);
  const restingOpacity = Number(StyleSheet.flatten(style)?.opacity ?? 1);

  const settle = (pressed: boolean) => {
    const next = pressed ? 1 : 0;
    progress.value = reducedMotion ? next : withTiming(next, {
      duration: pressed ? PRESS_IN_MS : PRESS_OUT_MS,
      easing: pressed ? PRESS_EASING_REANIMATED : PAGE_EASING_REANIMATED,
    });
  };
  const pressStyle = useAnimatedStyle(() => {
    const held = disabled ? 0 : progress.value;
    const sunk = width.value === 0 ? 1 : Math.max(MIN_PRESSED_SCALE, 1 - (2 * PRESS_DEPTH) / width.value);
    return {
      opacity: restingOpacity * (1 - held * (1 - PRESSED_OPACITY)),
      transform: [{scale: reducedMotion ? 1 : 1 - held * (1 - sunk)}],
      ...(pressScale == null
        ? null
        : {
            // Animated fills persist when omitted, so explicitly restore the disabled background.
            backgroundColor: disabled
              ? colors.disabled
              : interpolateColor(progress.value, [0, 1], [pressScale.from, pressScale.to]),
          }),
    };
  });

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onLayout={(event) => {
        width.value = event.nativeEvent.layout.width;
        onLayout?.(event);
      }}
      onPressIn={(event) => {
        settle(true);
        onPressIn?.(event);
      }}
      onPress={(event) => {
        // Tick on the click, not on touch-down: a press that starts on a card and turns into a
        // scroll is never a click, and must not tick. Every enabled control ticks; a disabled one
        // reports no click at all.
        if (!disabled) {
          void GatenHaptics.play("tick").catch(() => {});
        }
        onPress?.(event);
      }}
      onPressOut={(event) => {
        settle(false);
        onPressOut?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[
        style,
        pressStyle,
        showFocusRing && focused && {
          outlineWidth: 2,
          outlineColor: colors.accent,
          outlineOffset: 2,
        },
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}
