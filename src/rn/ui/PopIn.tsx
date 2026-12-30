/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * A card that arrives over the page: a dialog settles into its place, and a menu grows out of the
 * button that opened it. The `Modal` around it fades the backdrop, and fades both out on the way back.
 * A tap on the card stays on the card, so it never reaches a backdrop that closes on tap.
 */
import React, {useEffect} from "react";
import type {StyleProp, ViewStyle} from "react-native";
import Animated, {useAnimatedStyle, useReducedMotion, useSharedValue, withTiming} from "react-native-reanimated";
import {MOVE_MS, PAGE_EASING_REANIMATED} from "./tokens";

export function PopIn({
  from = 0.94,
  origin = "center",
  style,
  children,
}: {
  /** The share of its size the card starts at. */
  from?: number;
  /** The point it grows out of, as a `transformOrigin`. */
  origin?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(reducedMotion ? 1 : 0);
  useEffect(() => {
    if (!reducedMotion) progress.value = withTiming(1, {duration: MOVE_MS, easing: PAGE_EASING_REANIMATED});
  }, [progress, reducedMotion]);
  const arriving = useAnimatedStyle(() => ({transform: [{scale: from + (1 - from) * progress.value}]}));
  return (
    <Animated.View
      onStartShouldSetResponder={() => true}
      style={[style, {transformOrigin: origin}, arriving]}
    >
      {children}
    </Animated.View>
  );
}
