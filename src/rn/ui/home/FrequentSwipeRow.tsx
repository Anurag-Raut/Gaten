/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import React, {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {StyleSheet, Text, View, type LayoutChangeEvent} from "react-native";
import {Gesture, GestureDetector} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import * as GatenHaptics from "../../native/GatenHaptics";
import {
  getFrequentSwipeTips,
  markFrequentSwipePeekShown,
  markFrequentSwipeUsed,
  type FrequentSwipeTips,
} from "../../native/GatenAppInfo";
import {Icon} from "../components";
import {holdPager} from "../pagerHold";
import {useTheme} from "../theme";
import {PAGE_EASING_REANIMATED, spacing, typeScale} from "../tokens";
import {
  FREQUENT_SWIPE_ACTIVATE_X,
  FREQUENT_SWIPE_FAIL_Y,
  frequentSwipeArmed,
  frequentSwipeOffset,
  frequentSwipeOutcome,
  type FrequentSwipeActions,
} from "../search/frequentLookups";

/** A released row that did not act springs home without bouncing past it. */
const SETTLE_SPRING = {mass: 1, stiffness: 520, damping: 46, overshootClamping: true} as const;
/** A row that was swiped away finishes leaving in this long. */
const LEAVE_MS = 180;
/** The peek: how far the first row slides each way, and its timing. */
const PEEK_DISTANCE = 80;
const PEEK_DELAY_MS = 600;
const PEEK_OUT_MS = 300;
const PEEK_ACROSS_MS = 460;
const PEEK_HOME_MS = 320;

/** What every "Looked up often" on screen has read of the swipe tips, so a remount never re-reads. */
let storedTips: FrequentSwipeTips | null = null;

/**
 * The persisted swipe tips — whether the one-time peek has played, whether the reader has completed a
 * swipe — and the two writes that move them. Null until the stored flags are read (and if they cannot
 * be), so nothing is taught on a guess.
 */
export function useFrequentSwipeTips() {
  const [tips, setTips] = useState<FrequentSwipeTips | null>(storedTips);
  useEffect(() => {
    if (storedTips != null) return;
    let live = true;
    getFrequentSwipeTips().then(
      (read) => {
        storedTips = storedTips ?? {peekShown: read.peekShown, swiped: read.swiped};
        if (live) setTips(storedTips);
      },
      (error: unknown) => console.warn("Could not read the swipe tips", error),
    );
    return () => {
      live = false;
    };
  }, []);
  const update = useCallback((patch: Partial<FrequentSwipeTips>) => {
    storedTips = {...(storedTips ?? {peekShown: false, swiped: false}), ...patch};
    setTips(storedTips);
  }, []);
  const markPeekPlayed = useCallback(() => {
    if (storedTips?.peekShown) return;
    update({peekShown: true});
    void markFrequentSwipePeekShown().catch((error: unknown) =>
      console.warn("Could not store the swipe peek", error),
    );
  }, [update]);
  const markSwiped = useCallback(() => {
    if (storedTips?.swiped) return;
    update({swiped: true});
    void markFrequentSwipeUsed().catch((error: unknown) =>
      console.warn("Could not store the first swipe", error),
    );
  }, [update]);
  return {tips, markPeekPlayed, markSwiped};
}

/**
 * A "Looked up often" row that is swiped: right adds the word to Anki (an accent panel with a plus and
 * "Anki" opens on the left), left takes it off the list (a danger panel with "Remove" opens on the
 * right). A release past the threshold acts — remove slides the row away, add springs it home while
 * the add runs — and anything less springs back; crossing the threshold ticks. A word already in Anki
 * opens a quiet "In Anki" panel that never acts; without AnkiDroid a right swipe does nothing, and
 * while an add runs the row takes no swipe at all. With [peek] the row slides a little right, then
 * left, once, to show both panels.
 */
export function FrequentSwipeRow({
  actions,
  peek,
  onPeekPlayed,
  onAdd,
  onRemove,
  onSwiped,
  children,
}: {
  actions: FrequentSwipeActions;
  peek: boolean;
  onPeekPlayed: () => void;
  onAdd: () => void;
  onRemove: () => void;
  /** A swipe acted: what retires the hint line. */
  onSwiped: () => void;
  children: ReactNode;
}) {
  const {colors} = useTheme();
  const reducedMotion = useReducedMotion();
  const width = useSharedValue(0);
  const offset = useSharedValue(0);
  const armed = useSharedValue(false);

  // The pager hold lasts from touch-down to release, and never outlives the row.
  const release = useRef<(() => void) | null>(null);
  const hold = useCallback(() => {
    release.current?.();
    release.current = holdPager();
  }, []);
  const letGo = useCallback(() => {
    release.current?.();
    release.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);

  const tick = useCallback(() => {
    void GatenHaptics.play("tick").catch(() => {});
  }, []);
  const act = useCallback(
    (outcome: "add" | "remove") => {
      onSwiped();
      if (outcome === "add") onAdd();
      else onRemove();
    },
    [onAdd, onRemove, onSwiped],
  );

  const enabled = actions.right !== "none" || actions.left;
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX([-FREQUENT_SWIPE_ACTIVATE_X, FREQUENT_SWIPE_ACTIVATE_X])
        .failOffsetY([-FREQUENT_SWIPE_FAIL_Y, FREQUENT_SWIPE_FAIL_Y])
        .onBegin(() => {
          "worklet";
          runOnJS(hold)();
        })
        .onUpdate((event) => {
          "worklet";
          const next = frequentSwipeOffset(event.translationX, width.value, actions);
          offset.value = next;
          const nowArmed = frequentSwipeArmed(next, width.value, actions);
          if (nowArmed !== armed.value) {
            armed.value = nowArmed;
            if (nowArmed) runOnJS(tick)();
          }
        })
        .onEnd((event, success) => {
          "worklet";
          const outcome = success
            ? frequentSwipeOutcome(offset.value, event.velocityX, width.value, actions)
            : "none";
          // A flick that acts short of the threshold never ticked on the way: tick as it acts.
          if (outcome !== "none" && !armed.value) runOnJS(tick)();
          armed.value = false;
          if (outcome === "remove") {
            if (reducedMotion) {
              runOnJS(act)("remove");
              return;
            }
            offset.value = withTiming(-width.value, {duration: LEAVE_MS}, (finished) => {
              if (finished) runOnJS(act)("remove");
            });
            return;
          }
          offset.value = reducedMotion ? 0 : withSpring(0, SETTLE_SPRING);
          if (outcome === "add") runOnJS(act)("add");
        })
        .onFinalize(() => {
          "worklet";
          runOnJS(letGo)();
        }),
    [enabled, actions, width, offset, armed, hold, letGo, tick, act, reducedMotion],
  );

  // The one-time peek: right (only when a right swipe shows a panel), then left, then home.
  useEffect(() => {
    if (!peek) return;
    onPeekPlayed();
    const right = actions.right === "none" ? 0 : PEEK_DISTANCE;
    const left = actions.left ? -PEEK_DISTANCE : 0;
    const easing = PAGE_EASING_REANIMATED;
    offset.value = withDelay(
      PEEK_DELAY_MS,
      withSequence(
        withTiming(right, {duration: PEEK_OUT_MS, easing}),
        withTiming(left, {duration: PEEK_ACROSS_MS, easing}),
        withTiming(0, {duration: PEEK_HOME_MS, easing}),
      ),
    );
    // Played once per peek: a change of actions must not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peek]);

  const onLayout = (event: LayoutChangeEvent) => {
    width.value = event.nativeEvent.layout.width;
  };

  const rowStyle = useAnimatedStyle(() => ({transform: [{translateX: offset.value}]}));
  const leftPanelStyle = useAnimatedStyle(() => ({width: Math.max(offset.value, 0)}));
  const rightPanelStyle = useAnimatedStyle(() => ({width: Math.max(-offset.value, 0)}));

  const inAnki = actions.right === "inAnki";
  return (
    <View onLayout={onLayout} style={styles.frame}>
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {actions.right !== "none" ? (
          <Animated.View
            style={[
              styles.panel,
              styles.leftPanel,
              {backgroundColor: inAnki ? colors.accentSubtle : colors.accent},
              leftPanelStyle,
            ]}
          >
            <View style={styles.panelContent}>
              <Icon
                name={inAnki ? "check" : "add"}
                size={20}
                color={inAnki ? colors.onPrimaryContainer : colors.onPrimary}
              />
              <Text
                numberOfLines={1}
                ellipsizeMode="clip"
                style={[typeScale.labelLarge, {color: inAnki ? colors.onPrimaryContainer : colors.onPrimary}]}
              >
                {inAnki ? "In Anki" : "Anki"}
              </Text>
            </View>
          </Animated.View>
        ) : null}
        {actions.left ? (
          <Animated.View
            style={[styles.panel, styles.rightPanel, {backgroundColor: colors.error}, rightPanelStyle]}
          >
            <View style={styles.panelContent}>
              <Text
                numberOfLines={1}
                ellipsizeMode="clip"
                style={[typeScale.labelLarge, {color: colors.background}]}
              >
                Remove
              </Text>
            </View>
          </Animated.View>
        ) : null}
      </View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[{backgroundColor: colors.background}, rowStyle]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {overflow: "hidden"},
  panel: {position: "absolute", top: 0, bottom: 0, overflow: "hidden", justifyContent: "center"},
  // Each panel grows from its own edge with the row's travel; its label stays pinned to that edge, so
  // a short reveal shows the glyph first and the clip hides the rest.
  leftPanel: {left: 0, alignItems: "flex-start", paddingLeft: spacing.l},
  rightPanel: {right: 0, alignItems: "flex-end", paddingRight: spacing.l},
  panelContent: {flexDirection: "row", alignItems: "center", gap: spacing.xs},
});
