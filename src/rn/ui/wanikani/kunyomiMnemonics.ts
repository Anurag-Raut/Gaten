/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Whether a vocabulary word actually reads a component kanji with one of its kun'yomi readings.
 * A word without kana is left alone (a whole-kanji word like 明日 may have a reading that does not
 * come from its parts), and the other kanji in the word are allowed to take any reading.
 */
const KANA = /[\u3040-\u309F\u30A0-\u30FF]/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds an anchored pattern from [word]: kana stays literal, the tested [kanji] becomes its
 * [kunyomi] followed by anything, and every other character matches at least one character. The
 * pattern must match one of the word's accepted [readings].
 */
export function wordUsesKunyomi(
  word: string,
  readings: readonly string[],
  kanji: string,
  kunyomi: string,
): boolean {
  const characters = Array.from(word);
  if (!characters.includes(kanji)) return false;
  if (!characters.some((character) => KANA.test(character))) return false;
  const pattern = characters
    .map((character) => {
      if (character === kanji) return `${escapeRegExp(kunyomi)}.*`;
      if (KANA.test(character)) return escapeRegExp(character);
      return ".+";
    })
    .join("");
  const matcher = new RegExp(`^${pattern}$`);
  return readings.some((reading) => matcher.test(reading));
}
