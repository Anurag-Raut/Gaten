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

/** What a screen reader and the long press call taking a word off "Looked up often" (the row's `−`). */
export const REMOVE_FREQUENT_LABEL = "Remove from this list";

/** What a screen reader calls the row's `+`. */
export const ADD_FREQUENT_LABEL = "Add to Anki";

/** The snackbar line after a word is taken off "Looked up often" with `−`. */
export function hiddenFrequentMessage(headword: string): string {
  return `${headword} removed from this list`;
}

/** The snackbar line after a word left "Looked up often" because `+` put it in Anki. */
export function addedFrequentMessage(headword: string): string {
  return `Added ${headword} to Anki`;
}

/** The snackbar line when Undo could not take the note back out of Anki. */
export function undoAddFailedMessage(headword: string, reason: string): string {
  return `Could not remove ${headword} from Anki. ${reason}`;
}

/** How long the snackbar offers Undo before it goes. */
export const HIDDEN_SNACKBAR_MS = 6000;

/** The export states a row's `+` reads (useAnkiExport's ExportState kinds). */
export type FrequentExportKind = "idle" | "checking" | "busy" | "done" | "removing" | "failed";

/**
 * What the `+` column of one row shows: nothing but a reserved slot without AnkiDroid, the plus, a
 * spinner while a write is under way, the check once the word is in Anki, or the error glyph (which
 * tries again).
 */
export type FrequentAddSlot = "unavailable" | "add" | "busy" | "added" | "failed";

/** Which of a row's two buttons show, and which can be pressed. */
export interface FrequentRowControls {
  add: FrequentAddSlot;
  canPressAdd: boolean;
  canPressRemove: boolean;
}

/**
 * The row's `+` and `−` for one export state. `−` is always drawn, in the same column whether or not
 * `+` is; while an Anki write for the word is under way, neither can be pressed.
 */
export function frequentRowControls(canAdd: boolean, kind: FrequentExportKind): FrequentRowControls {
  const writing = kind === "busy" || kind === "checking" || kind === "removing";
  const add: FrequentAddSlot = !canAdd
    ? "unavailable"
    : writing
      ? "busy"
      : kind === "done"
        ? "added"
        : kind === "failed"
          ? "failed"
          : "add";
  return {add, canPressAdd: add === "add" || add === "failed", canPressRemove: !writing};
}

/**
 * Whether a `+` press just put the word in Anki, so its row leaves the list: the state turned into
 * "done" during this press. A failure, an add still under way, or a word that was already done before
 * the press keeps the row.
 */
export function leavesAfterAdd(before: FrequentExportKind, after: FrequentExportKind): boolean {
  return after === "done" && before !== "done";
}

/**
 * The notes an Undo of `+` may delete: the plan's notes when every one was created at or after the
 * press ([since], epoch ms — an AnkiDroid note id is its creation time). A note that predates the press
 * is the reader's own, so nothing is deleted and the answer is null. No notes is an empty list.
 */
export function notesAddedSince(notes: readonly {noteId: number}[], since: number): number[] | null {
  if (notes.some((note) => note.noteId < since)) return null;
  return notes.map((note) => note.noteId);
}
