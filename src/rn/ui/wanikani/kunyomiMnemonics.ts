/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Which reading pills a kanji or a word offers, and the WaniKani mnemonic behind each. Pure, so the
 * choice can be tested without a screen.
 */
import type {WaniKaniKunyomiMnemonic} from "../../native/GatenWaniKani";

/** One kind of reading a kanji has. */
export interface ReadingGroup {
  type: "onyomi" | "kunyomi";
  readings: readonly string[];
}

export interface ReadingPill {
  key: string;
  glyph: string;
  name?: string;
  /** Null when WaniKani teaches no mnemonic for it: the pill is shown but cannot be chosen. */
  mnemonic: string | null;
  /** The word the mnemonic was written for, when it is not the subject's own. */
  from?: string;
  accessibilityLabel: string;
}

const KANA = /[぀-ヿ]/;
export const READING_TYPE_NAMES = {onyomi: "On’yomi", kunyomi: "Kun’yomi"};

/**
 * A kanji's pills, one list per group. The first reading of [primaryType] is the one the kanji's own
 * [mnemonic] teaches; any other kun’yomi has the mnemonic of the word that teaches it, from [entries].
 */
export function kanjiReadingPills(
  groups: readonly ReadingGroup[],
  primaryType: string | null,
  mnemonic: string,
  entries: readonly WaniKaniKunyomiMnemonic[],
): ReadingPill[][] {
  return groups.map(({type, readings}) =>
    readings.map((reading, index) => {
      const primary = type === primaryType && index === 0;
      const entry =
        !primary && type === "kunyomi" ? entries.find((item) => item.kunyomi === reading) : undefined;
      const text = primary ? mnemonic.trim() : entry?.mnemonic;
      return {
        key: `${type}:${reading}`,
        glyph: reading,
        mnemonic: text ? text : null,
        from: entry && `${entry.word}（${entry.reading}）`,
        accessibilityLabel: `${reading}, ${READING_TYPE_NAMES[type]}, ${text ? "show" : "no"} mnemonic`,
      };
    }),
  );
}

/**
 * The words that teach the kun’yomi a word is read with, as pills: 貫く and 通る for 貫き通す.
 * [entries] are those of every kanji in the word, keyed by the kanji.
 */
export function wordReadingPills(
  word: string,
  readings: readonly string[],
  entries: Readonly<Record<string, readonly WaniKaniKunyomiMnemonic[]>>,
): ReadingPill[] {
  return Object.entries(entries).flatMap(([kanji, list]) =>
    list
      .filter((entry) => entry.word !== word && wordUsesKunyomi(word, readings, kanji, entry.kunyomi))
      .map((entry) => ({
        key: `${entry.word}:${entry.reading}`,
        glyph: entry.word,
        name: entry.reading,
        mnemonic: entry.mnemonic,
        accessibilityLabel: `${entry.word}, ${entry.reading}, show mnemonic`,
      })),
  );
}

/**
 * Whether [word] reads [kanji] with [kunyomi]: its kana must match one of [readings] in place, while
 * its other kanji may be read any way. A word with no kana is never matched, since a reading such as
 * あした for 明日 does not come from its parts.
 */
export function wordUsesKunyomi(
  word: string,
  readings: readonly string[],
  kanji: string,
  kunyomi: string,
): boolean {
  if (!word.includes(kanji) || !KANA.test(word)) return false;
  const pattern = Array.from(word, (character) =>
    character === kanji ? `${kunyomi}.*` : KANA.test(character) ? character : ".+",
  ).join("");
  const matcher = new RegExp(`^${pattern}$`);
  return readings.some((reading) => matcher.test(reading));
}
