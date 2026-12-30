/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The WaniKani review and lesson cards' own identity chrome: the subject-type badge that keeps a
 * vocabulary, radical or kanji recognisable before and after an answer, the subject itself, the task
 * label that says whether a meaning or a reading is being asked for, and the field it is typed into.
 *
 * These are WaniKani's own cue colours, held apart from the reader's accent and from the correctness
 * colours, so a subject keeps its type even when it is answered wrongly. The values are the approved
 * design's, one set per theme, and live here so the review and the lesson cannot drift apart.
 */
import React from "react";
import {StyleSheet, Text, TextInput, View} from "react-native";
import {withTiming} from "react-native-reanimated";
import {KANJI_LETTERING, MOVE_MS, PAGE_EASING_REANIMATED, spacing, typeScale} from "../tokens";
import {useTheme} from "../theme";
import {AnswerInput, AnswerShake} from "./review-ui";
import {RADICAL_DRAWING_SIZE, RadicalDrawing} from "./WaniKaniRadical";
import {romajiToHiragana} from "./wanikani-romaji";
import {WANIKANI_TYPE_LABELS} from "./wanikani-labels";
import type {WaniKaniLessonItem} from "../../native/GatenWaniKani";

type SubjectType = WaniKaniLessonItem["type"];

interface IdentityColor {
  /** The dot and label ink on the badge or pill. */
  ink: string;
  /** The badge or pill's own soft fill. */
  soft: string;
}

interface IdentityPalette {
  vocabulary: IdentityColor;
  kanji: IdentityColor;
  radical: IdentityColor;
}

const LIGHT: IdentityPalette = {
  vocabulary: {ink: "#8739D7", soft: "#F5ECFF"},
  kanji: {ink: "#DD2388", soft: "#FCEAF4"},
  radical: {ink: "#1688D0", soft: "#E9F4FD"},
};

const DARK: IdentityPalette = {
  vocabulary: {ink: "#CB9DF7", soft: "#342241"},
  kanji: {ink: "#F28CBC", soft: "#3A2634"},
  radical: {ink: "#84C9F4", soft: "#1E3444"},
};

/** A kana vocabulary wears the vocabulary colour; every other kind maps to its own. */
function subjectColor(palette: IdentityPalette, type: SubjectType): IdentityColor {
  return type === "kanji"
    ? palette.kanji
    : type === "radical"
      ? palette.radical
      : palette.vocabulary;
}

/**
 * The subject's type and its level: the coloured badge at the leading edge, the level at the trailing
 * one. The type is never replaced by a correctness colour, so it stays readable after an answer.
 */
export function SubjectBadge({type, level}: {type: SubjectType; level: number}) {
  const {colors, dark} = useTheme();
  const color = subjectColor(dark ? DARK : LIGHT, type);
  return (
    <View style={styles.badgeRow}>
      <View style={[styles.badge, {backgroundColor: color.soft}]}>
        <View style={[styles.dot, {backgroundColor: color.ink}]} />
        <Text style={[styles.badgeLabel, {color: color.ink}]}>{WANIKANI_TYPE_LABELS[type]}</Text>
      </View>
      {level > 0 && <Text style={[styles.level, {color: colors.onSurfaceVariant}]}>Level {level}</Text>}
    </View>
  );
}

/** The meaning or reading the card is asking for, under the glyph, as plain text. */
export function TaskLabel({task}: {task: "meaning" | "reading"}) {
  const {colors} = useTheme();
  return (
    <Text style={[styles.taskLabel, {color: colors.onSurface}]}>
      {task === "reading" ? "Reading" : "Meaning"}
    </Text>
  );
}

/** The subject a card is about: its characters, or the drawing of a radical that has none. */
export function SubjectGlyph({subjectId, characters}: {subjectId: number; characters: string | null}) {
  const {colors} = useTheme();
  // A single kanji gets the larger hero step; words use a display size that leaves room for longer
  // vocabulary on narrow screens.
  const single = characters != null && [...characters].length === 1;
  return (
    <View style={styles.glyphSlot}>
      {characters == null ? (
        <RadicalDrawing subjectId={subjectId} style={styles.radicalInSlot} />
      ) : (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.glyph, single ? styles.glyphSingle : styles.glyphWord, {color: colors.onSurface}]}
        >
          {characters}
        </Text>
      )}
    </View>
  );
}

/**
 * The field a meaning or a reading is typed into. One field serves every prompt of a session: a new
 * one, or one that stops being editable, would hide the keyboard and bring it back between questions.
 * The submit handler consumes the key's action without blurring for the same reason.
 */
/** How far to the side an arriving card starts. */
const ENTER_TRAVEL = 40;

/** The arrival of a card from the side it was asked for. */
export function cardEntering(forward: boolean) {
  return () => {
    "worklet";
    const timing = {duration: MOVE_MS, easing: PAGE_EASING_REANIMATED};
    return {
      initialValues: {opacity: 0, transform: [{translateX: forward ? ENTER_TRAVEL : -ENTER_TRAVEL}]},
      animations: {
        opacity: withTiming(1, timing),
        transform: [{translateX: withTiming(0, timing)}],
      },
    };
  };
}

export function AnswerField({
  inputRef,
  reading,
  entry,
  shakeKey,
  color,
  editable = true,
  caretHidden,
  onEntry,
  onSubmit,
}: {
  inputRef: React.Ref<TextInput>;
  reading: boolean;
  entry: string;
  shakeKey: string | null;
  color: string;
  editable?: boolean;
  caretHidden?: boolean;
  onEntry: (text: string) => void;
  onSubmit: () => void;
}) {
  const {colors} = useTheme();
  return (
    <View style={styles.answerField}>
      <AnswerShake shakeKey={shakeKey}>
        {/* Drawn here, not as the input's native hint: once the text is erased Android places
            the caret from the hint's layout and it lands at the right edge. With no hint the
            empty field centres its caret like any other centred text. */}
        {entry === "" && (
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
          value={entry}
          onChangeText={(text) => onEntry(reading ? romajiToHiragana(text) : text)}
          editable={editable}
          autoFocus
          caretHidden={caretHidden}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
          submitBehavior="submit"
          accessibilityLabel={reading ? "Reading answer" : "Meaning answer"}
          style={{color}}
          onSubmitEditing={onSubmit}
        />
      </AnswerShake>
    </View>
  );
}

// The slot keeps the task label and answer field at one height across kanji, vocabulary and radical
// prompts. The single-kanji line box is 80 dp; a radical's drawn box is taller, so the slot takes the
// larger of the two and centres every glyph or drawing inside it.
const GLYPH_SLOT_HEIGHT = Math.max(typeScale.glyphHero.lineHeight, RADICAL_DRAWING_SIZE);

const styles = StyleSheet.create({
  glyphSlot: {
    height: GLYPH_SLOT_HEIGHT,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  radicalInSlot: {marginTop: 0, marginBottom: 0},
  glyph: {textAlign: "center", width: "100%"},
  glyphSingle: {...typeScale.glyphHero, ...KANJI_LETTERING},
  glyphWord: {...typeScale.displayMedium, ...KANJI_LETTERING},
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
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: spacing.m,
  },
  dot: {width: 7, height: 7, borderRadius: 4, marginEnd: spacing.s},
  badgeLabel: {...typeScale.labelMedium},
  level: {...typeScale.bodySmall},
  taskLabel: {...typeScale.bodyMedium},
});
