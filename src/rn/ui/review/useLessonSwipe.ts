/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The teaching card's sideways swipe: left for the next step, right for the one before, the same
 * moves as the footer's Next and Back. The card follows the finger, and the subject above it comes
 * along only when the swipe crosses into another subject. The quiz cannot be stepped back out of, so
 * the last step resists a swipe and leaves starting it to the button.
 */
import {useLayoutEffect, useRef} from "react";
import {Gesture} from "react-native-gesture-handler";
import {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {PAGE_EASING_REANIMATED, PAGE_SLIDE_DURATION_MS} from "../tokens";
import {FREQUENT_SWIPE_ACTIVATE_X, FREQUENT_SWIPE_FAIL_Y} from "../search/frequentLookups";
import type {WaniKaniLessonSession} from "./review-store";
import {teachBack, teachDone, teachForward} from "./wanikani-lesson-steps";

/** The share of the width, or the speed in dp/s, that turns a drag into a step. */
const COMMIT_SHARE = 0.25;
const COMMIT_VELOCITY = 600;
const LEAVE_MS = 140;
/** The step is asked for before the card is gone, so the next one is ready when it is. */
const STEP_MS = 60;
const RESISTANCE = 0.15;
/** How far to the side an arriving card starts. */
const ENTER_TRAVEL = 40;

/** The arrival of a card from the side it was asked for. */
function cardEntering(forward: boolean) {
  return () => {
    "worklet";
    const timing = {duration: PAGE_SLIDE_DURATION_MS, easing: PAGE_EASING_REANIMATED};
    return {
      initialValues: {opacity: 0, transform: [{translateX: forward ? ENTER_TRAVEL : -ENTER_TRAVEL}]},
      animations: {
        opacity: withTiming(1, timing),
        transform: [{translateX: withTiming(0, timing)}],
      },
    };
  };
}

export function useLessonSwipe({
  session,
  width,
  onNext,
  onStepBack,
}: {
  session: WaniKaniLessonSession;
  width: number;
  onNext: () => void;
  onStepBack: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const {batch, teachIndex, teachStep} = session;
  const teaching = session.phase === "teaching";
  const next = teachForward(batch, teachIndex, teachStep);
  const previous = teachBack(batch, teachIndex, teachStep);
  const canNext = next !== "quiz";
  const canBack = previous != null;
  const nextSubject = next !== "quiz" && next.teachIndex !== teachIndex;
  const previousSubject = previous != null && previous.teachIndex !== teachIndex;

  const position = teaching ? teachDone(batch, teachIndex, teachStep) : Infinity;
  const shown = useRef({batch, position});
  const forward = shown.current.batch !== batch || position >= shown.current.position;

  const offset = useSharedValue(0);
  const start = useSharedValue(0);
  const leaving = useSharedValue(0);
  // The new card is already in place under its own arrival, so the drag that brought it is over.
  useLayoutEffect(() => {
    shown.current = {batch, position};
    offset.value = 0;
  }, [batch, position, offset]);

  const gesture = Gesture.Pan()
    .enabled(teaching)
    .activeOffsetX([-FREQUENT_SWIPE_ACTIVATE_X, FREQUENT_SWIPE_ACTIVATE_X])
    .failOffsetY([-FREQUENT_SWIPE_FAIL_Y, FREQUENT_SWIPE_FAIL_Y])
    .onStart((event) => {
      start.value = event.translationX;
    })
    .onUpdate((event) => {
      const travel = event.translationX - start.value;
      const open = travel < 0 ? canNext : canBack;
      offset.value = open ? travel : travel * RESISTANCE;
    })
    .onEnd((event, success) => {
      const travel = event.translationX - start.value;
      const left = travel < 0;
      const flung = Math.abs(event.velocityX) > COMMIT_VELOCITY && event.velocityX < 0 === left;
      const commits =
        success && (left ? canNext : canBack) && (flung || Math.abs(travel) > width * COMMIT_SHARE);
      if (!commits) {
        offset.value = withTiming(0, {duration: PAGE_SLIDE_DURATION_MS, easing: PAGE_EASING_REANIMATED});
        return;
      }
      const step = left ? onNext : onStepBack;
      if (reducedMotion) {
        runOnJS(step)();
        return;
      }
      offset.value = withTiming(left ? -width : width, {duration: LEAVE_MS});
      leaving.value = 0;
      leaving.value = withTiming(1, {duration: STEP_MS}, (finished) => {
        if (finished) runOnJS(step)();
      });
    });

  const stepStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, Math.abs(offset.value) / width),
    transform: [{translateX: offset.value}],
  }));
  const subjectStyle = useAnimatedStyle(() => {
    const travel = (offset.value < 0 ? nextSubject : previousSubject) ? offset.value : 0;
    return {
      opacity: 1 - Math.min(1, Math.abs(travel) / width),
      transform: [{translateX: travel}],
    };
  });

  return {gesture, stepStyle, subjectStyle, entering: reducedMotion ? undefined : cardEntering(forward)};
}
