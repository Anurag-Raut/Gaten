/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The plain rules behind "Looked up often" and the lookup count chip, kept free of React and of the
 * native modules so they run under node's test runner.
 */

/** How many words Home's "Looked up often" shows. */
export const FREQUENT_SHOWN = 5;

/** How many candidates Home reads, so words already in Anki can be skipped and five still remain. */
export const FREQUENT_CANDIDATES = 15;

/** A lookup count shows on a word from its second lookup on. */
export const COUNT_LINE_MIN = 2;

/** The count chip's text, or null when the word has not been looked up often enough to show one. */
export function lookupCountText(count: number | null | undefined): string | null {
  if (count == null || count < COUNT_LINE_MIN) return null;
  return `${count} lookups · 30 days`;
}

/** What a screen reader says for the chip, in place of its compact text. */
export function lookupCountLabel(count: number): string {
  return `Looked up ${count} times in the last 30 days`;
}

/**
 * The first [limit] candidates that are not already in Anki, in the order given.
 *
 * [inAnki] is asked one candidate at a time and only until enough are kept, so a long list never
 * costs more AnkiDroid queries than it needs. Null means AnkiDroid cannot be asked — not installed or
 * not permitted — and then nothing is skipped. A check that fails keeps the word: a word the reader
 * already has is a smaller harm than hiding one they do not.
 */
export async function selectFrequent<T>(
  candidates: readonly T[],
  inAnki: ((candidate: T) => Promise<boolean>) | null,
  limit: number = FREQUENT_SHOWN,
): Promise<T[]> {
  if (inAnki == null) return candidates.slice(0, limit);
  const kept: T[] = [];
  for (const candidate of candidates) {
    if (kept.length >= limit) break;
    let present = false;
    try {
      present = await inAnki(candidate);
    } catch {
      present = false;
    }
    if (!present) kept.push(candidate);
  }
  return kept;
}

/** The rows left once the reader hides [entryId] from the list, in the order given. */
export function withoutFrequent<T extends {entry: {id: number}}>(rows: readonly T[], entryId: number): T[] {
  return rows.filter((row) => row.entry.id !== entryId);
}

/** What a screen reader and the long press call hiding a word from "Looked up often". */
export const HIDE_FREQUENT_LABEL = "Hide from this list";

/** The snackbar line after a word is hidden from "Looked up often". */
export function hiddenFrequentMessage(headword: string): string {
  return `${headword} hidden from this list`;
}

/** How long the "hidden" snackbar offers Undo before it goes. */
export const HIDDEN_SNACKBAR_MS = 6000;
