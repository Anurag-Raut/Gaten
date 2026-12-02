/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * One WaniKani review in progress: the subject, the part of it being asked, and the field the answer
 * goes into.
 *
 * The screen is the queue's own shape. A subject asks for its meaning, and for its reading too when
 * WaniKani quizzes one — radicals and kana vocabulary are asked for their meaning alone, because
 * that is all WaniKani records for them. A part is finished when the right answer has been typed: a
 * wrong one is counted against that part, shows the answer in red, and asks for it to be typed before
 * the subject moves on, which is WaniKani's own rule; a right one shows in green and moves straight
 * on, as WaniKani's own flow does. That is why a wrong answer stops on its own card behind a Continue:
 * the button only clears the field for the retry, and the next check — not the button — finishes the
 * part. The review is submitted when every part of the subject is done, never when a field is typed.
 *
 * A radical that has no character is drawn from WaniKani's own image of it, fetched through the same
 * reference lookup the kanji pages use and cached on the device. That is the only way such a subject
 * can be asked about at all — its name is the answer, so the name cannot be the prompt.
 */
import React, {useEffect, useMemo, useRef, useState} from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import {KeyboardAvoidingView} from "react-native-keyboard-controller";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {
  CONTENT_COLUMN,
  contentInsetFor,
  KANJI_LETTERING,
  spacing,
  typeScale,
} from "../tokens";
import {useTheme} from "../theme";
import {Collapsible, DisclosureChevron} from "../Collapsible";
import {PressableScale} from "../PressableScale";
import {
  ActionFooter,
  AnswerInput,
  AnswerShake,
  BusyRow,
  Feedback,
  FilledAction,
  ProgressLine,
  SubHeader,
} from "./review-ui";
import {SubjectBadge, TaskLabel} from "./wanikani-card-ui";
import {RadicalDrawing} from "./WaniKaniRadical";
import {WANIKANI_FAILURE_LABELS} from "./wanikani-labels";
import {romajiToHiragana} from "./wanikani-romaji";
import {reviewFontFor} from "./review-session";
import {reviewCue} from "./wanikani-cue";
import {MnemonicText} from "../reference/ReferenceText";
import {useJudgedAnswer} from "./useJudgedAnswer";
import {PronunciationButton} from "./PronunciationButton";
import type {WaniKaniReviewItem} from "../../native/GatenWaniKani";
import {synonymsFor, type WaniKaniSession} from "./review-store";
import {DETAIL_TAB_LABELS, defaultDetailTab, type DetailTab} from "./wanikani-detail-tabs";

/**
 * The expanded answer behind "Show answer": the meaning or reading the subject carries, its mnemonic,
 * or its example sentences. Only what the subject actually has is offered, so a radical never grows a
 * fabricated reading and a subject without examples never grows a context tab.
 */
function ReviewDetails({item, tab}: {item: WaniKaniReviewItem; tab: DetailTab}) {
  const {colors} = useTheme();
  if (tab === "reading") {
    return (
      <View style={styles.detailBlock}>
        <Text style={[styles.detailLabel, {color: colors.onSurfaceVariant}]}>Primary reading</Text>
        <View style={styles.readingRow}>
          <Text style={[styles.detailJapanese, {color: colors.onSurface}]}>{item.primaryReading ?? ""}</Text>
          <PronunciationButton
            subjectId={item.subjectId}
            reading={item.primaryReading}
            audios={item.audios}
          />
        </View>
        {item.readingMnemonic !== "" && (
          <>
            <Text style={[styles.detailLabel, styles.detailLabelSpaced, {color: colors.onSurfaceVariant}]}>
              Mnemonic
            </Text>
            <MnemonicText style={[styles.detailText, {color: colors.onSurface}]}>{item.readingMnemonic}</MnemonicText>
          </>
        )}
      </View>
    );
  }
  if (tab === "context") {
    return (
      <View style={styles.detailBlock}>
        {item.contextSentences.map((sentence, index) => (
          <View key={index} style={index > 0 ? styles.contextSpaced : undefined}>
            <Text style={[styles.detailText, {color: colors.onSurface}]}>{sentence.japanese}</Text>
            <Text style={[styles.contextEnglish, {color: colors.onSurfaceVariant}]}>{sentence.english}</Text>
          </View>
        ))}
      </View>
    );
  }
  // What WaniKani marks primary is the one big line of this tab, wearing the same hero lettering the
  // primary reading does; every other accepted meaning follows in the quiet ink, so a word with a
  // dozen of them still reads as one answer.
  const alternates = item.meanings.filter((meaning) => meaning !== item.primaryMeaning);
  return (
    <View style={styles.detailBlock}>
      <Text style={[styles.detailLabel, {color: colors.onSurfaceVariant}]}>Primary meaning</Text>
      <Text style={[styles.detailJapanese, {color: colors.onSurface}]}>{item.primaryMeaning}</Text>
      {alternates.length > 0 && (
        <>
          <Text style={[styles.detailLabel, styles.detailLabelSpaced, {color: colors.onSurfaceVariant}]}>
            Other meanings
          </Text>
          <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant, marginTop: spacing.xs}]}>
            {alternates.join(" · ")}
          </Text>
        </>
      )}
      {item.meaningMnemonic !== "" && (
        <>
          <Text style={[styles.detailLabel, styles.detailLabelSpaced, {color: colors.onSurfaceVariant}]}>
            Mnemonic
          </Text>
          <MnemonicText style={[styles.detailText, {color: colors.onSurface}]}>{item.meaningMnemonic}</MnemonicText>
        </>
      )}
    </View>
  );
}

/**
 * The reader's own synonyms for the subject, and — on the wrong meaning answer being held — the offer
 * to add what they typed. Quiet text actions, no card: the accent is the action, the ink is the
 * state. The note says plainly what happened, including that adding a synonym after a miss does not
 * undo the miss, because on WaniKani it does not either.
 */
function SynonymSection({
  session,
  onAdd,
  onRemove,
}: {
  session: WaniKaniSession;
  onAdd: () => void;
  onRemove: (text: string) => void;
}) {
  const {colors} = useTheme();
  const item = session.items[session.index];
  if (item == null) return null;
  const own = synonymsFor(session, session.index);
  const typed = session.reviewedEntry.trim();
  const offered =
    session.phase === "reviewed" &&
    session.part === "meaning" &&
    typed !== "" &&
    !own.some((synonym) => synonym.toLowerCase() === typed.toLowerCase());
  if (own.length === 0 && !offered && session.synonymNote == null) return null;
  const disabled = session.synonymBusy;
  return (
    <View style={styles.detailBlock}>
      {own.length > 0 && (
        <>
          <Text style={[styles.detailLabel, {color: colors.onSurfaceVariant}]}>Your synonyms</Text>
          {own.map((synonym) => (
            <View key={synonym} style={styles.synonymRow}>
              <Text style={[styles.synonymText, {color: colors.onSurface}]}>{synonym}</Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`Remove synonym ${synonym}`}
                accessibilityState={{disabled}}
                disabled={disabled}
                onPress={() => onRemove(synonym)}
                style={styles.synonymAction}
              >
                <Text style={[styles.synonymActionLabel, {color: colors.accent, opacity: disabled ? 0.4 : 1}]}>
                  Remove
                </Text>
              </PressableScale>
            </View>
          ))}
        </>
      )}
      {offered && (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Add ${typed} as a synonym`}
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={onAdd}
          style={[styles.synonymAdd, own.length > 0 && styles.detailLabelSpaced]}
        >
          <Text style={[styles.synonymActionLabel, {color: colors.accent, opacity: disabled ? 0.4 : 1}]}>
            {`Add “${typed}” as a synonym`}
          </Text>
        </PressableScale>
      )}
      {session.synonymNote != null && (
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.synonymNote,
            {color: session.synonymNote.tone === "error" ? colors.error : colors.onSurfaceVariant},
          ]}
        >
          {session.synonymNote.text}
        </Text>
      )}
    </View>
  );
}

export function WaniKaniReview({
  session,
  busy,
  onBack,
  onEntry,
  onCheck,
  onContinue,
  onRetrySubmit,
  onToggleWrapUp,
  onAddSynonym,
  onRemoveSynonym,
}: {
  session: WaniKaniSession;
  busy: boolean;
  onBack: () => void;
  onEntry: (text: string) => void;
  onCheck: () => void;
  onContinue: () => void;
  onRetrySubmit: () => void;
  onToggleWrapUp: () => void;
  onAddSynonym: () => void;
  onRemoveSynonym: (text: string) => void;
}) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const {width} = useWindowDimensions();
  const contentInset = contentInsetFor(width);
  const item = session.items[session.index];
  const reading = session.part === "reading";
  const submitting = session.phase === "submitting";
  const reviewed = session.phase === "reviewed";
  const correct = session.phase === "correct";
  const failed = session.phase === "submitFailed";

  // Taps on the prompt's character, per subject, when the font varies: each tap moves that subject
  // one face along, and the count is kept so the subject's reading prompt wears the same face.
  const [fontTaps, setFontTaps] = useState<Record<number, number>>({});
  const [revealed, setRevealed] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTab>("meaning");
  const inputRef = useRef<TextInput>(null);

  // A new part or a new subject starts with the answer hidden; the reader opens `Show answer` when
  // they want it, and a wrong answer never opens it for them. When they do open it, the details open
  // on the part being asked — Reading for a reading prompt — and a manual tab choice then holds
  // until the next subject or part resets the panel.
  useEffect(() => {
    setRevealed(false);
    setActiveTab(defaultDetailTab(session.part, item));
  }, [session.index, session.part]);
  // Continue re-arms the same card; the field it cleared is the one the reader now needs.
  useEffect(() => {
    if (session.phase === "answering" && session.retrying) inputRef.current?.focus();
  }, [session.phase, session.retrying]);
  // The answer's own cue, fired on the judgement and not on the renders that follow it; the key it
  // returns is what the answer field's shake is pinned to. A refused reading is not a judgement, but
  // it earns the same shake and the same buzz: the tap did not go through.
  const shakeKey = useJudgedAnswer(reviewCue, session);

  const tabs = useMemo<DetailTab[]>(() => {
    const list: DetailTab[] = ["meaning"];
    if (item != null && item.readings.length > 0) list.push("reading");
    if (item != null && item.contextSentences.length > 0) list.push("context");
    return list;
  }, [item]);

  if (item == null) return null;

  const characters = item.characters;
  // A single kanji gets the larger hero step; words use a wrapped display size that leaves room
  // for longer vocabulary on narrow screens.
  const single = characters != null && [...characters].length === 1;
  const progress = session.doneParts / Math.max(1, session.totalParts);
  // The typed answer wears the outcome: red on the wrong answer held for its retry, green on a
  // correct one while it is sent. The underline beneath it stays the action accent either way.
  const answerColor = reviewed
    ? colors.error
    : session.feedback?.tone === "right"
      ? colors.success
      : colors.onSurface;
  return (
    <View style={[styles.screen, {backgroundColor: colors.background, paddingTop: insets.top}]}>
      <KeyboardAvoidingView style={styles.screen} behavior="padding">
        <SubHeader
          title="WaniKani"
          right={`${session.cursor + 1} of ${session.totalParts}`}
          onBack={onBack}
        />
        <View style={{paddingHorizontal: contentInset}}>
          <ProgressLine value={progress} height={3} />
        </View>
        {/* Wrap up sits under the progress line, quiet: text, not a button. On, it says how many
            prompts are left and offers the whole queue back. */}
        <View style={[styles.wrapUpRow, {paddingHorizontal: contentInset}]}>
          <Text style={[styles.wrapUpStatus, {color: colors.onSurfaceVariant}]}>
            {session.wrapUp ? `Wrapping up · ${session.totalParts - session.cursor} left` : ""}
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={session.wrapUp ? "Resume the full session" : "Wrap up this session"}
            accessibilityState={{disabled: submitting || failed}}
            disabled={submitting || failed}
            onPress={onToggleWrapUp}
            style={styles.wrapUpAction}
          >
            <Text style={[styles.wrapUpLabel, {color: colors.accent, opacity: submitting || failed ? 0.4 : 1}]}>
              {session.wrapUp ? "Resume all" : "Wrap up"}
            </Text>
          </PressableScale>
        </View>
        {/* The footer sits under the keyboard while the reader types, so a save in flight is stated
            above the scrolling card instead: it stays on screen at any scroll position and the
            keyboard cannot cover it. The next prompt replaces it. */}
        {submitting && (
          <View style={[styles.pending, {paddingHorizontal: contentInset}]}>
            <BusyRow message="Saving to WaniKani" />
          </View>
        )}
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          style={styles.screen}
          contentContainerStyle={[styles.question, {paddingBottom: footerHeight + spacing.xl}]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.reviewContent, {paddingHorizontal: contentInset}]}>
            <SubjectBadge type={item.type} level={item.level} />
            <View style={styles.hero}>
              {characters == null ? (
                <RadicalDrawing subjectId={item.subjectId} />
              ) : (
                <PressableScale
                  accessibilityRole={session.varyFont ? "button" : undefined}
                  accessibilityLabel={session.varyFont ? `${characters}. Change font` : undefined}
                  disabled={!session.varyFont}
                  onPress={() =>
                    setFontTaps((taps) => ({...taps, [session.index]: (taps[session.index] ?? 0) + 1}))
                  }
                  style={styles.promptPress}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      styles.prompt,
                      single ? styles.promptSingle : styles.promptWord,
                      session.varyFont && {
                        fontFamily: reviewFontFor(session.index, fontTaps[session.index] ?? 0),
                        fontWeight: "normal",
                      },
                      {color: colors.onSurface},
                    ]}
                  >
                    {characters}
                  </Text>
                </PressableScale>
              )}
              <View style={styles.taskPillWrap}>
                <TaskLabel task={reading ? "reading" : "meaning"} />
              </View>
            </View>
            <View style={styles.answerField}>
              {/* A judged answer holds the card with the answer in the field: the input stays editable
                  while it is held, while the retry a wrong one asks for is typed, and while the answer
                  is sent, and Enter continues from either stop instead of checking again. The submit
                  handler consumes the key's action without blurring, so focus — and the keyboard the
                  IME chooses to leave up — survive the judgement. */}
              <AnswerShake shakeKey={shakeKey}>
                {/* Drawn here, not as the input's native hint: once the text is erased Android places
                    the caret from the hint's layout and it lands at the right edge. With no hint the
                    empty field centres its caret like any other centred text. */}
                {session.entry === "" && (
                  <Text
                    pointerEvents="none"
                    accessible={false}
                    style={[styles.answerPlaceholder, {color: colors.onSurfaceVariant}]}
                  >
                    {reading ? "こたえ" : "Type the meaning"}
                  </Text>
                )}
                <AnswerInput
                  ref={inputRef}
                  key={`${session.index}:${session.part}`}
                  value={session.entry}
                  onChangeText={(text) => onEntry(reading ? romajiToHiragana(text) : text)}
                  editable={session.phase !== "submitFailed"}
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  returnKeyType="done"
                  submitBehavior="submit"
                  accessibilityLabel={reading ? "Reading answer" : "Meaning answer"}
                  style={{color: answerColor}}
                  onSubmitEditing={() => {
                    if (correct || reviewed) onContinue();
                    else if (session.phase === "answering" && session.entry.trim() !== "") onCheck();
                  }}
                />
              </AnswerShake>
            </View>
            {session.entryRefused && (
              <Text accessibilityLiveRegion="polite" style={[styles.refused, {color: colors.onSurfaceVariant}]}>
                {session.refusalText ?? "Remove invalid characters"}
              </Text>
            )}
            {session.feedback != null && (
              <Feedback tone={session.feedback.tone} text={session.feedback.text} />
            )}
            {session.feedback != null && (
              <>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityState={{expanded: revealed}}
                  accessibilityLabel={revealed ? "Hide answer" : "Show answer"}
                  onPress={() => setRevealed((open) => !open)}
                  style={[styles.revealRow, {borderTopColor: colors.outlineVariant}]}
                >
                  <Text style={[styles.revealLabel, {color: colors.onSurface}]}>
                    {revealed ? "Hide answer" : "Show answer"}
                  </Text>
                  <DisclosureChevron expanded={revealed} size={20} color={colors.onSurfaceVariant} />
                </PressableScale>
                <Collapsible expanded={revealed}>
                  {tabs.length > 1 && (
                    <View style={[styles.tabRow, {borderBottomColor: colors.outlineVariant}]}>
                      {tabs.map((tab) => {
                        const selected = tab === activeTab;
                        return (
                          <PressableScale
                            key={tab}
                            accessibilityRole="tab"
                            accessibilityState={{selected}}
                            onPress={() => setActiveTab(tab)}
                            style={styles.tabCell}
                          >
                            <Text
                              style={[
                                styles.tabLabel,
                                {
                                  color: selected ? colors.onSurface : colors.onSurfaceVariant,
                                  fontWeight: selected ? "700" : "500",
                                },
                              ]}
                            >
                              {DETAIL_TAB_LABELS[tab]}
                            </Text>
                            {selected && <View style={[styles.tabUnderline, {backgroundColor: colors.accent}]} />}
                          </PressableScale>
                        );
                      })}
                    </View>
                  )}
                  <ReviewDetails item={item} tab={activeTab} />
                  {activeTab === "meaning" && (
                    <SynonymSection session={session} onAdd={onAddSynonym} onRemove={onRemoveSynonym} />
                  )}
                </Collapsible>
              </>
            )}
            {failed && (
              <Text accessibilityLiveRegion="polite" style={[styles.failure, {color: colors.error}]}>
                {session.authRejected
                  ? "WaniKani refused the saved token, so this review was not saved. Reconnect and start the queue again."
                  : `This review was not saved: ${
                      session.failure == null ? "WaniKani could not be reached" : WANIKANI_FAILURE_LABELS[session.failure]
                    }. Sending it again is safe — WaniKani records a review once.`}
              </Text>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {/* Keep the action beneath the keyboard; its Done key submits the answer. */}
      <ActionFooter bottomInset={insets.bottom} onHeightChange={setFooterHeight}>
        {failed ? (
          <FilledAction
            label={session.authRejected ? "Reconnect" : "Send again"}
            disabled={busy}
            onPress={session.authRejected ? onBack : onRetrySubmit}
          />
        ) : reviewed || correct ? (
          <FilledAction label="Continue" onPress={onContinue} />
        ) : (
          <FilledAction
            label="Check answer"
            disabled={busy || submitting || session.entry.trim() === ""}
            onPress={onCheck}
          />
        )}
      </ActionFooter>
    </View>
  );
}

/** Lettering of the card's big hero character; the primary reading echoes it so they can't drift. */
const HERO_LETTERING = KANJI_LETTERING;

const styles = StyleSheet.create({
  screen: {flex: 1},
  question: {
    flexGrow: 1,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xl,
  },
  reviewContent: CONTENT_COLUMN,
  hero: {alignItems: "center", marginTop: spacing.m, marginBottom: spacing.m},
  promptPress: {width: "100%"},
  prompt: {textAlign: "center", marginTop: spacing.m, width: "100%"},
  wrapUpRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44},
  wrapUpStatus: {...typeScale.bodySmall, flexShrink: 1},
  wrapUpAction: {minHeight: 44, justifyContent: "center", paddingStart: spacing.m},
  wrapUpLabel: {...typeScale.labelMedium},
  promptSingle: {...typeScale.glyphHero, ...HERO_LETTERING},
  promptWord: {...typeScale.displayMedium, ...HERO_LETTERING},
  taskPillWrap: {marginTop: spacing.m},
  answerField: {position: "relative", width: "100%", marginTop: spacing.s},
  answerPlaceholder: {
    ...typeScale.headline,
    letterSpacing: 0,
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    textAlign: "center",
    textAlignVertical: "center",
  },
  revealRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 52,
    borderTopWidth: 1,
  },
  revealLabel: {...typeScale.labelMedium},
  refused: {...typeScale.bodySmall, marginTop: spacing.s},
  tabRow: {flexDirection: "row", alignItems: "stretch", minHeight: 50, borderBottomWidth: 1},
  tabCell: {flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center"},
  tabLabel: {...typeScale.bodySmall},
  tabUnderline: {position: "absolute", bottom: 0, width: "70%", height: 3, borderRadius: 2},
  detailBlock: {paddingVertical: spacing.l},
  detailLabel: {...typeScale.labelMedium},
  detailLabelSpaced: {marginTop: spacing.l},
  detailText: {...typeScale.bodyMedium, marginTop: spacing.xs},
  detailJapanese: {...typeScale.glyphMedium, marginTop: spacing.xs, ...HERO_LETTERING},
  readingRow: {flexDirection: "row", alignItems: "center", gap: spacing.s},
  contextSpaced: {marginTop: spacing.l},
  contextEnglish: {...typeScale.bodySmall, marginTop: spacing.xs},
  synonymRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44},
  synonymText: {...typeScale.bodyMedium, flexShrink: 1},
  synonymAction: {minHeight: 44, justifyContent: "center", paddingStart: spacing.m},
  synonymAdd: {minHeight: 44, justifyContent: "center"},
  synonymActionLabel: {...typeScale.labelMedium},
  synonymNote: {...typeScale.bodySmall, marginTop: spacing.s},
  failure: {...typeScale.bodySmall, marginTop: spacing.m},
  pending: {marginTop: spacing.m},
});
