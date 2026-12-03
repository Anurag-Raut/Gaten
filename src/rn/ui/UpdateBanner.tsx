/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The in-app update snackbar: one line, one action and a close button, floating just above the bottom
 * bar and wearing the bar's own surface. It blocks nothing, and it is only drawn on a tab's root so
 * it never lies over a review's answer buttons or another pushed page's controls.
 */
import React, {useEffect, useState} from "react";
import {AppState, StyleSheet, Text, View} from "react-native";
import Animated, {FadeInDown, FadeOutDown} from "react-native-reanimated";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import * as UpdateBridge from "../native/GatenUpdate";
import {Button, IconButton} from "./components";
import {useTheme} from "./theme";
import {
  BOTTOM_BAR_HEIGHT,
  CONTENT_COLUMN,
  FLOATING_BAR_ELEVATION,
  shape,
  spacing,
  typeScale,
} from "./tokens";

const COPY: Record<UpdateBridge.UpdatePrompt, {message: string; action: string}> = {
  available: {message: "New version available", action: "Update"},
  ready: {message: "Update ready", action: "Restart"},
};

function useUpdatePrompt(): UpdateBridge.UpdatePrompt | null {
  const [prompt, setPrompt] = useState<UpdateBridge.UpdatePrompt | null>(null);
  useEffect(() => {
    let live = true;
    let request = 0;
    const read = () => {
      const current = ++request;
      UpdateBridge.getPrompt()
        .then((next) => {
          if (live && current === request) {
            setPrompt(next);
          }
        })
        .catch(() => {
          // No banner is the right answer to a prompt that cannot be read.
        });
    };
    const changes = UpdateBridge.onPromptChanged(read);
    // An event raised while nothing was listening is recovered by reading again on return.
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        read();
      }
    });
    read();
    return () => {
      live = false;
      changes.remove();
      appState.remove();
    };
  }, []);
  return prompt;
}

export function UpdateBanner({visible}: {visible: boolean}) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  const prompt = useUpdatePrompt();
  if (!visible || prompt === null) {
    return null;
  }
  const {message, action} = COPY[prompt];
  return (
    <View
      pointerEvents="box-none"
      style={[styles.dock, {bottom: insets.bottom + BOTTOM_BAR_HEIGHT + spacing.s}]}
    >
      <Animated.View
        key={prompt}
        entering={FadeInDown.duration(220)}
        exiting={FadeOutDown.duration(160)}
        accessibilityLiveRegion="polite"
        style={[styles.bar, {backgroundColor: colors.bottom, borderColor: colors.outlineVariant}]}
      >
        <Text style={[typeScale.titleSmall, styles.message, {color: colors.onSurface}]}>{message}</Text>
        <Button label={action} variant="text" onPress={UpdateBridge.accept} />
        <IconButton name="close" size={20} accessibilityLabel="Dismiss" onPress={UpdateBridge.dismiss} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {position: "absolute", left: 0, right: 0, paddingHorizontal: spacing.contentInset},
  bar: {
    ...CONTENT_COLUMN,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingStart: spacing.l,
    paddingEnd: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: shape.medium,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: FLOATING_BAR_ELEVATION,
  },
  message: {flex: 1},
});
