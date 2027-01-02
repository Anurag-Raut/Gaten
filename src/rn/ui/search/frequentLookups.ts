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

/**
 * The notes an Undo of an add may delete: the plan's notes when every one was created at or after the
 * press ([since], epoch ms — an AnkiDroid note id is its creation time). A note that predates the press
 * is the reader's own, so nothing is deleted and the answer is null. No notes is an empty list.
 */
export function notesAddedSince(notes: readonly {noteId: number}[], since: number): number[] | null {
  if (notes.some((note) => note.noteId < since)) return null;
  return notes.map((note) => note.noteId);
}
