/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * One WaniKani lesson batch: the subjects are taught one card at a time, then quizzed the same way a
 * review is. The two phases share one screen because they are one sitting - the reader is introduced
 * to a handful of subjects, then asked about each of them.
 *
 * A card is not one screen either: a subject is taught as its meaning, its reading, what it is built
 * from, then how it is used - one step at a time, each only when its data exists (see
 * `lessonStepsOf`). The subject's badge and glyph stay on screen while only the step beneath them
 * changes, so the step is the unit its Next and its Back move in: the reader can re-read the meaning
 * of the word before them without losing their place in the batch.
 *
 * The quiz is judged exactly like a review - the same checks, nudges and answer details - and a wrong
 * answer stops on its card behind Continue the same way. Unlike a review it cannot be edited there:
 * the missed part comes back later in the quiz. A finished subject is kept on the device and sent in
 * the background, and the last one of a batch leads straight into the next batch.
 */
import React, {useEffect, useRef, useState} from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import {GestureDetector} from "react-native-gesture-handler";
import {KeyboardAvoidingView, useKeyboardState} from "react-native-keyboard-controller";
import Animated, {FadeIn} from "react-native-reanimated";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {CONTENT_COLUMN, contentInsetFor, spacing, typeScale} from "../tokens";
import {Button} from "../components";
import {useTheme} from "../theme";
import {
  ActionFooter,
  BusyRow,
  Feedback,
  FilledAction,
  ProgressLine,
  SubHeader,
} from "./review-ui";
import {AnswerField, SubjectBadge, SubjectGlyph, TaskLabel} from "./wanikani-card-ui";
import {WANIKANI_FAILURE_LABELS} from "./wanikani-labels";
import {lessonCue} from "./wanikani-cue";
import {AnswerRefusal, WaniKaniAnswerDetails, WaniKaniComposition} from "./WaniKaniAnswerDetails";
import {useJudgedAnswer} from "./useJudgedAnswer";
import {useLessonSwipe} from "./useLessonSwipe";
import {PronunciationButton} from "./PronunciationButton";
import {
  atTeachStart,
  lessonProgress,
  lessonStepsOf,
  teachForward,
  type LessonStep,
} from "./wanikani-lesson-steps";
import {ReferenceMeanings} from "../reference/ReferenceMeanings";
import {
  FIRST_SECTION_GAP,
  ReferenceBody,
  ReferenceReading,
  ReferenceSection,
  ReferenceWord,
} from "../reference/ReferenceText";
import {ReferenceExampleList} from "../reference/ReferenceExamples";
import type {WaniKaniLessonSession} from "./review-store";
import type {WaniKaniLessonItem} from "../../native/GatenWaniKani";

/**
 * One teaching step's content. Every step is a titled block in the shared reference language, so a
 * meaning, a reading and a word's components all read the same way on this screen as they do in the
 * lookup sheet and the Anki answer.
 */
function TeachingStep({item, step}: {item: WaniKaniLessonItem; step: LessonStep}) {
  switch (step) {
    case "reading":
      return (
        <ReferenceSection title="Reading" topGap={FIRST_SECTION_GAP}>
          <ReferenceReading readings={item.readings}>
            <PronunciationButton
              subjectId={item.subjectId}
              reading={item.primaryReading}
              audios={item.audios}
            />
          </ReferenceReading>
          {item.readingMnemonic !== "" && <ReferenceBody>{item.readingMnemonic}</ReferenceBody>}
        </ReferenceSection>
      );
    case "composition":
      return (
        <WaniKaniComposition
          type={item.type}
          components={item.components}
          topGap={FIRST_SECTION_GAP}
        />
      );
    case "examples":
      // WaniKani gives a kanji no sentences, only the words it appears in, so a kanji's examples are
      // those words and a vocabulary subject's are its sentences.
      return item.contextSentences.length > 0 ? (
        <ReferenceSection title="Example sentences" topGap={FIRST_SECTION_GAP}>
          <ReferenceExampleList examples={item.contextSentences.slice(0, 3)} />
        </ReferenceSection>
      ) : (
        <ReferenceSection title="Used in" topGap={FIRST_SECTION_GAP}>
          {item.relatedWords.map((word, index) => (
            <ReferenceWord
              key={index}
              characters={word.characters}
              reading={word.reading}
              meaning={word.meaning}
            />
          ))}
        </ReferenceSection>
      );
    case "meaning":
      return (
        <ReferenceSection title="Meaning" topGap={FIRST_SECTION_GAP}>
          <ReferenceMeanings meanings={item.meanings} />
          {item.meaningMnemonic !== "" && <ReferenceBody>{item.meaningMnemonic}</ReferenceBody>}
        </ReferenceSection>
      );
  }
}

/** How long the next batch may take before the wait is shown. */
const NEXT_BATCH_WAIT_MS = 400;

export function WaniKaniLesson({
  session,
  busy,
  onBack,
  onStepBack,
  onNext,
  onEntry,
  onCheck,
  onContinue,
  onRetrySubmit,
}: {
  session: WaniKaniLessonSession;
  busy: boolean;
  onBack: () => void;
  onStepBack: () => void;
  onNext: () => void;
  onEntry: (text: string) => void;
  onCheck: () => void;
  onContinue: () => void;
  onRetrySubmit: () => void;
}) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const keyboardVisible = useKeyboardState((keyboard) => keyboard.isVisible);
  const {width} = useWindowDimensions();
  const contentInset = contentInsetFor(width);
  const scrollRef = useRef<ScrollView>(null);
  const inputRef = useRef<TextInput>(null);
  // The answer's own cue, fired on the judgement and not on the renders that follow it; the key it
  // returns is what the answer field's shake is pinned to. A refused entry earns the same shake.
  const shakeKey = useJudgedAnswer(lessonCue, session);
  const paused = session.phase === "reviewed";
  const teaching = session.phase === "teaching";
  const item = teaching ? session.batch[session.teachIndex] : session.batch[session.quizIndex];

  // The step before this one may have been long, so every step or prompt swap starts reading at the
  // top of the card rather than wherever the last one was left scrolled to.
  useEffect(() => {
    scrollRef.current?.scrollTo({y: 0, animated: false});
  }, [session.teachIndex, session.teachStep, session.turn]);
  useEffect(() => {
    if (session.phase === "quizzing") inputRef.current?.focus();
  }, [session.phase, session.turn]);
  const swipe = useLessonSwipe({session, width, onNext, onStepBack});

  if (item == null) return null;

  const reading = session.part === "reading";
  const starting = session.phase === "starting";
  const failed = session.phase === "startFailed";
  // The typed answer wears the outcome, as in a review: red while a wrong one is read, green while a
  // correct one is sent.
  const answerColor = paused
    ? colors.error
    : session.feedback?.tone === "right"
      ? colors.success
      : colors.onSurface;
  // The quiz counts subjects with nothing left to ask, so a missed prompt never moves it back.
  const finished = session.batch.length - new Set(session.queue.map((prompt) => prompt.index)).size;
  const position = teaching ? session.teachIndex : Math.min(finished, session.batch.length - 1);
  const atStart = atTeachStart(session);
  const step = teaching ? lessonStepsOf(item)[session.teachStep] : null;
  const lastStep =
    teaching && teachForward(session.batch, session.teachIndex, session.teachStep) === "quiz";

  return (
    <View style={[styles.screen, {backgroundColor: colors.background, paddingTop: insets.top}]}>
      <KeyboardAvoidingView style={styles.screen} behavior="padding">
        <SubHeader
          title="WaniKani"
          right={`${position + 1} of ${session.batch.length}`}
          onBack={atStart || !teaching ? onBack : onStepBack}
        />
        <View style={{paddingHorizontal: contentInset}}>
          {/* Keyed by the phase and batch, so each starts from an empty line. */}
          <ProgressLine
            key={`${teaching ? "teach" : "quiz"}:${session.batch[0].subjectId}`}
            value={lessonProgress(session)}
            height={3}
          />
        </View>
        <GestureDetector gesture={swipe.gesture}>
          <View style={styles.screen} collapsable={false}>
            <ScrollView
              ref={scrollRef}
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              style={styles.screen}
              contentContainerStyle={[
                styles.body,
                // The keyboard covers the footer. Room for it then would only make the card scroll.
                {paddingBottom: (keyboardVisible ? 0 : footerHeight) + spacing.xl},
              ]}
              keyboardShouldPersistTaps="handled"
            >
              <View style={[styles.content, {paddingHorizontal: contentInset}]}>
                <Animated.View style={swipe.subjectStyle}>
                  <Animated.View
                    key={teaching ? session.teachIndex : `quiz:${session.turn}`}
                    entering={swipe.entering}
                  >
                    <SubjectBadge type={item.type} level={item.level} />
                    <View style={styles.hero}>
                      <SubjectGlyph subjectId={item.subjectId} characters={item.characters} />
                      {!teaching && (
                        <View style={styles.taskPillWrap}>
                          <TaskLabel task={reading ? "reading" : "meaning"} />
                        </View>
                      )}
                    </View>
                  </Animated.View>
                </Animated.View>
                {teaching ? (
                  <Animated.View style={swipe.stepStyle}>
                    <Animated.View
                      key={`${session.teachIndex}:${session.teachStep}`}
                      entering={swipe.entering}
                    >
                      {step != null && <TeachingStep item={item} step={step} />}
                    </Animated.View>
                  </Animated.View>
                ) : (
                  <>
                    <AnswerField
                      inputRef={inputRef}
                      reading={reading}
                      entry={session.entry}
                      shakeKey={shakeKey}
                      color={answerColor}
                      editable={!failed}
                      caretHidden={paused}
                      onEntry={onEntry}
                      onSubmit={() => {
                        if (paused) onContinue();
                        else if (session.entry.trim() !== "") onCheck();
                      }}
                    />
                    {session.entryRefused && <AnswerRefusal text={session.refusalText} />}
                    {session.feedback != null && (
                      <Feedback centered tone={session.feedback.tone} text={session.feedback.text} />
                    )}
                    {paused && (
                      <WaniKaniAnswerDetails key={session.turn} item={item} part={session.part} />
                    )}
                    {failed && (
                      <Text
                        accessibilityLiveRegion="polite"
                        style={[typeScale.bodySmall, {color: colors.error, marginTop: spacing.m}]}
                      >
                        {session.authRejected
                          ? "WaniKani is not connected, so this lesson was not saved. Reconnect and start the batch again."
                          : `This lesson was not saved: ${
                              session.failure == null
                                ? "WaniKani could not be reached"
                                : WANIKANI_FAILURE_LABELS[session.failure]
                            }. Your answer is kept here, so you can try again.`}
                      </Text>
                    )}
                  </>
                )}
              </View>
            </ScrollView>
            {starting && session.queue.length === 1 && (
              <Animated.View
                entering={FadeIn.delay(NEXT_BATCH_WAIT_MS)}
                style={[styles.loading, {backgroundColor: colors.background}]}
              >
                <BusyRow message="Loading your next lessons" />
              </Animated.View>
            )}
          </View>
        </GestureDetector>
      </KeyboardAvoidingView>
      {/* Keep the action beneath the keyboard; its Done key submits the answer. */}
      <ActionFooter bottomInset={insets.bottom} onHeightChange={setFooterHeight}>
        {teaching && atStart ? (
          <FilledAction label={lastStep ? "Start quiz" : "Next"} disabled={busy} onPress={onNext} />
        ) : teaching ? (
          <View style={styles.stepActions}>
            <Button
              label="Back"
              variant="outlined"
              accessibilityLabel="Previous step"
              onPress={onStepBack}
              style={styles.stepBack}
            />
            <FilledAction
              label={lastStep ? "Start quiz" : "Next"}
              disabled={busy}
              onPress={onNext}
              style={styles.stepNext}
            />
          </View>
        ) : paused ? (
          <FilledAction label="Continue" onPress={onContinue} />
        ) : failed ? (
          <FilledAction
            label={session.authRejected ? "Reconnect" : "Try again"}
            disabled={busy}
            onPress={session.authRejected ? onBack : onRetrySubmit}
          />
        ) : (
          <FilledAction
            label="Check answer"
            disabled={busy || starting || session.entry.trim() === ""}
            onPress={onCheck}
          />
        )}
      </ActionFooter>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  body: {
    flexGrow: 1,
    paddingTop: spacing.l,
    paddingBottom: spacing.xl,
  },
  content: CONTENT_COLUMN,
  hero: {alignItems: "center", marginTop: spacing.m, marginBottom: spacing.m},
  taskPillWrap: {marginTop: spacing.m},
  stepActions: {flexDirection: "row", alignItems: "center", gap: spacing.m},
  stepBack: {flex: 1},
  stepNext: {flex: 2},
  loading: {...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center"},
});
