/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The "Reading" section of a WaniKani subject, the same on its page, in a review's answer and in a
 * lesson. When there is more than one reading to learn, each is a pill and only the chosen one's
 * mnemonic is shown.
 */
import React, {useEffect, useState} from "react";
import {StyleSheet, Text, View} from "react-native";
import * as GatenWaniKani from "../../native/GatenWaniKani";
import type {WaniKaniAudio, WaniKaniKunyomiMnemonic} from "../../native/GatenWaniKani";
import {distinctIdeographs} from "../components";
import {
  ReferenceBody,
  ReferenceReading,
  ReferenceSection,
  ReferenceTile,
  ReferenceTileGroup,
} from "../reference/ReferenceText";
import {PronunciationButton} from "../review/PronunciationButton";
import {useTheme} from "../theme";
import {spacing, typeScale} from "../tokens";
import {
  kanjiReadingPills,
  readingTypeName,
  wordReadingPills,
  type ReadingGroup,
  type ReadingPill,
} from "./kunyomiMnemonics";

type KunyomiEntries = Record<string, WaniKaniKunyomiMnemonic[]>;

/**
 * The kun’yomi mnemonics of every kanji in [characters], read once [active]. They are an extra: until
 * they arrive, and when they cannot be read, the section simply has none.
 */
function useKunyomiEntries(characters: string, active: boolean): KunyomiEntries {
  const [entries, setEntries] = useState<KunyomiEntries>({});
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
        void Promise.all(
      distinctIdeographs(characters).map(async (character) => [
        character,
        await GatenWaniKani.kunyomiMnemonics(character).catch(() => []),
      ]),
    ).then((pairs) => {
      if (!cancelled) setEntries(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [characters, active]);
  return entries;
}

/** Groups of reading pills over the chosen one's mnemonic; [fallback] is shown while none is chosen. */
function ReadingPills({
  groups,
  initialKey,
  fallback,
  flat,
}: {
  groups: {caption: string | null; pills: ReadingPill[]}[];
  initialKey?: string;
  fallback?: string;
  flat: boolean;
}) {
  const {colors} = useTheme();
  const [chosenKey, setChosenKey] = useState(initialKey);
  const chosen = groups.flatMap((group) => group.pills).find((pill) => pill.key === chosenKey);
  const mnemonic = chosen == null ? fallback : chosen.mnemonic;
  const caption = [typeScale.labelSmall, {color: colors.onSurfaceVariant}];
  return (
    <View style={styles.pills}>
      <View style={styles.groups}>
        {groups.map((group, index) => (
          <View key={index} style={styles.group}>
            {group.caption != null && <Text style={caption}>{group.caption}</Text>}
            <ReferenceTileGroup>
              {group.pills.map((pill) => (
                <ReferenceTile
                  key={pill.key}
                  glyph={pill.glyph}
                  name={pill.name}
                  flat={flat}
                  muted={pill.mnemonic == null}
                  selected={pill.key === chosenKey}
                  onPress={pill.mnemonic == null ? undefined : () => setChosenKey(pill.key)}
                  accessibilityLabel={pill.accessibilityLabel}
                />
              ))}
            </ReferenceTileGroup>
          </View>
        ))}
      </View>
      {mnemonic != null && mnemonic !== "" && (
        <View>
          {chosen?.from != null && <Text style={caption}>From {chosen.from}</Text>}
          {/* The body's own top gap is meant for text under a large value; the pills already space it. */}
          <View style={styles.body}>
            <ReferenceBody selectable>{mnemonic}</ReferenceBody>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * A kanji with several [groups] of readings gets pills, opening on the reading its own mnemonic
 * teaches. Anything else states its reading, audio and mnemonic, and a word adds the words that teach
 * its kun’yomi. A caller keys it by subject, so the next one starts on its own first reading.
 */
export function WaniKaniReading({
  subjectId,
  characters,
  groups,
  readings,
  readingType = null,
  mnemonic,
  audios,
  active = true,
  flat = false,
  topGap,
}: {
  subjectId: number;
  characters: string;
  /** A kanji's readings by kind; left out for a word. */
  groups?: ReadingGroup[];
  /** The readings stated when there is nothing to choose between. */
  readings: readonly string[];
  /** The kind of reading the kanji's own mnemonic teaches. */
  readingType?: string | null;
  mnemonic: string;
  audios?: WaniKaniAudio[];
  /** False while the section is mounted but hidden, so that nothing is requested for it. */
  active?: boolean;
  flat?: boolean;
  topGap?: number;
}) {
  const choosable = groups != null && groups.flatMap((group) => group.readings).length > 1;
  const entries = useKunyomiEntries(characters, active && (groups == null || choosable));

  if (choosable) {
    const pills = kanjiReadingPills(groups, readingType, mnemonic, entries[characters] ?? []);
    const primary = groups.findIndex((group) => group.type === readingType);
    return (
      <ReferenceSection title="Reading" topGap={topGap}>
        <ReadingPills
          groups={groups.map((group, index) => ({caption: readingTypeName(group.type), pills: pills[index]}))}
          initialKey={pills[primary]?.[0].key}
          fallback={mnemonic}
          flat={flat}
        />
      </ReferenceSection>
    );
  }
  const words = groups == null ? wordReadingPills(characters, readings, entries) : [];
  return (
    <ReferenceSection title="Reading" topGap={topGap}>
      {readings.length > 0 && (
        <ReferenceReading readings={readings}>
          <PronunciationButton subjectId={subjectId} reading={readings[0]} audios={audios} />
        </ReferenceReading>
      )}
      {mnemonic.trim() !== "" && <ReferenceBody selectable>{mnemonic}</ReferenceBody>}
      {words.length > 0 && (
        <View style={styles.words}>
          <ReadingPills groups={[{caption: null, pills: words}]} initialKey={words[0].key} flat={flat} />
        </View>
      )}
    </ReferenceSection>
  );
}

const styles = StyleSheet.create({
  pills: {gap: spacing.l},
  // The kinds of reading sit side by side while they fit, which keeps the mnemonic near the pills.
  groups: {flexDirection: "row", flexWrap: "wrap", columnGap: spacing.xl, rowGap: spacing.l},
  group: {gap: spacing.s, maxWidth: "100%"},
  body: {marginTop: spacing.xs - spacing.m},
  words: {marginTop: spacing.l},
});
