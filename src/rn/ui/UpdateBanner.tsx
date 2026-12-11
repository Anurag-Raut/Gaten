/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import React, {useCallback, useEffect, useRef, useState} from "react";
import {
  AppState,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {FadeInDown, FadeOutDown, useReducedMotion} from "react-native-reanimated";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import * as UpdateBridge from "../native/GatenUpdate";
import {Button, Icon, IconButton} from "./components";
import type {IconName} from "./icons";
import {BusySpinner} from "./review/review-ui";
import {useTheme} from "./theme";
import {
  BOTTOM_BAR_HEIGHT,
  CONTENT_COLUMN,
  EXIT_EASING_REANIMATED,
  FLOATING_BAR_ELEVATION,
  PAGE_EASING_REANIMATED,
  contentInsetFor,
  shape,
  spacing,
  typeScale,
} from "./tokens";

type PromptConfig = {
  message: string;
  action?: {label: string; accessibilityHint: string};
  icon?: IconName;
  tone: "primary" | "error";
  loading?: boolean;
  dismissible: boolean;
};

const PROMPT_CONFIG: Record<UpdateBridge.UpdatePrompt, PromptConfig> = {
  available: {
    message: "Update available",
    action: {label: "Update", accessibilityHint: "Downloads the app update"},
    icon: "download",
    tone: "primary",
    dismissible: true,
  },
  ready: {
    message: "Update ready",
    action: {label: "Restart", accessibilityHint: "Restarts the app to apply the update"},
    icon: "check_circle",
    tone: "primary",
    dismissible: true,
  },
  restarting: {
    message: "Restarting",
    tone: "primary",
    loading: true,
    dismissible: false,
  },
  restart_failed: {
    message: "Couldn't restart",
    action: {label: "Play Store", accessibilityHint: "Opens Play Store to update the app"},
    icon: "error",
    tone: "error",
    dismissible: true,
  },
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
        .catch(() => {});
    };
    const changes = UpdateBridge.onPromptChanged(read);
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
  const {width} = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const prompt = useUpdatePrompt();
  const actionLatch = useRef(false);

  useEffect(() => {
    actionLatch.current = false;
  }, [prompt]);

  useEffect(() => {
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        actionLatch.current = false;
      }
    });
    return () => {
      appState.remove();
    };
  }, []);

  const handleAccept = useCallback(() => {
    if (actionLatch.current) {
      return;
    }
    actionLatch.current = true;
    UpdateBridge.accept();
  }, []);

  const handleDismiss = useCallback(() => {
    if (actionLatch.current) {
      return;
    }
    actionLatch.current = true;
    UpdateBridge.dismiss();
  }, []);

  const showBanner = visible && prompt !== null;
  const config = prompt !== null ? PROMPT_CONFIG[prompt] : null;
  const hasTrailingControls = config !== null && (config.action != null || config.dismissible);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dock,
        {
          bottom: insets.bottom + BOTTOM_BAR_HEIGHT + spacing.s,
          paddingHorizontal: contentInsetFor(width),
        },
      ]}
    >
      {showBanner && config !== null && (
        <Animated.View
          entering={
            reducedMotion
              ? undefined
              : FadeInDown.duration(220).easing(PAGE_EASING_REANIMATED)
          }
          exiting={
            reducedMotion
              ? undefined
              : FadeOutDown.duration(160).easing(EXIT_EASING_REANIMATED)
          }
          accessibilityLiveRegion="polite"
          style={[
            styles.bar,
            {
              backgroundColor: colors.bottom,
              borderColor: colors.outlineVariant,
              paddingEnd: hasTrailingControls ? spacing.xs : spacing.m,
            },
          ]}
        >
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.leadingSlot,
              {
                backgroundColor:
                  config.tone === "error"
                    ? colors.errorContainer
                    : colors.primaryContainer,
              },
            ]}
          >
            {config.loading ? (
              <BusySpinner size={18} color={colors.primary} />
            ) : config.icon != null ? (
              <Icon
                name={config.icon}
                size={18}
                color={config.tone === "error" ? colors.error : colors.primary}
              />
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[typeScale.titleSmall, styles.message, {color: colors.onSurface}]}
          >
            {config.message}
          </Text>
          {hasTrailingControls && (
            <View style={styles.actions}>
              {config.action != null && (
                <Button
                  label={config.action.label}
                  accessibilityHint={config.action.accessibilityHint}
                  variant="text"
                  style={styles.actionButton}
                  onPress={handleAccept}
                />
              )}
              {config.dismissible && (
                <IconButton
                  name="close"
                  size={18}
                  compact
                  accessibilityLabel="Dismiss"
                  onPress={handleDismiss}
                />
              )}
            </View>
          )}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  bar: {
    ...CONTENT_COLUMN,
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.s,
    paddingStart: spacing.m,
    paddingVertical: spacing.xs,
    borderRadius: shape.medium,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: FLOATING_BAR_ELEVATION,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: {width: 0, height: 0},
  },
  leadingSlot: {
    width: 32,
    height: 32,
    borderRadius: shape.brandTile,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  message: {
    flex: 1,
    flexShrink: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  actionButton: {
    paddingHorizontal: spacing.s,
  },
});
