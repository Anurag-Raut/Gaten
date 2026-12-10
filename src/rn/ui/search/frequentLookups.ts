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

/** What a screen reader and the long press call taking a word off "Looked up often" (a left swipe). */
export const REMOVE_FREQUENT_LABEL = "Remove from this list";

/** What a screen reader calls a right swipe on a "Looked up often" row. */
export const ADD_FREQUENT_LABEL = "Add to Anki";

/**
 * The muted line under "Looked up often" until the reader completes a first swipe. Without AnkiDroid a
 * right swipe does nothing, so the line only teaches the swipe that works.
 */
export function frequentSwipeHint(canAdd: boolean): string {
  return canAdd ? "Swipe right to add to Anki · left to remove" : "Swipe left to remove";
}

/** The snackbar line after a word is taken off "Looked up often" with a left swipe. */
export function hiddenFrequentMessage(headword: string): string {
  return `${headword} removed from this list`;
}

/** The snackbar line after a word left "Looked up often" because a right swipe put it in Anki. */
export function addedFrequentMessage(headword: string): string {
  return `Added ${headword} to Anki`;
}

/** The snackbar line when Undo could not take the note back out of Anki. */
export function undoAddFailedMessage(headword: string, reason: string): string {
  return `Could not remove ${headword} from Anki. ${reason}`;
}

/** How long the snackbar offers Undo before it goes. */
export const HIDDEN_SNACKBAR_MS = 6000;

/** The export states a row reads (useAnkiExport's ExportState kinds). */
export type FrequentExportKind = "idle" | "checking" | "busy" | "done" | "removing" | "failed";

/**
 * What a right swipe on a row does: add the word to Anki (also the retry after a failure), reveal a
 * non-acting "In Anki" panel that springs back, or nothing at all (no panel) without AnkiDroid or
 * while a write is under way.
 */
export type FrequentSwipeRight = "add" | "inAnki" | "none";

/** Which swipes one row takes. */
export interface FrequentSwipeActions {
  right: FrequentSwipeRight;
  /** A left swipe takes the word off the list. */
  left: boolean;
  /** An Anki write for the word is under way: the row shows a spinner and takes no swipe. */
  busy: boolean;
}

/** The swipes one row takes in one export state; while an Anki write runs, neither does. */
export function frequentSwipeActions(canAdd: boolean, kind: FrequentExportKind): FrequentSwipeActions {
  const busy = kind === "busy" || kind === "checking" || kind === "removing";
  if (busy) return {right: "none", left: false, busy: true};
  const right: FrequentSwipeRight = !canAdd ? "none" : kind === "done" ? "inAnki" : "add";
  return {right, left: true, busy: false};
}

/**
 * The row swipe's tuning. The pan takes the gesture after [FREQUENT_SWIPE_ACTIVATE_X] dp sideways —
 * under the tab pager's own drag slop, so the row wins a sideways drag on Home — and gives it up after
 * [FREQUENT_SWIPE_FAIL_Y] dp vertically, so the page keeps scrolling. A release acts past
 * [FREQUENT_SWIPE_ACT_FRACTION] of the row's width, or on a [FREQUENT_SWIPE_FLICK_VELOCITY] dp/s flick
 * that travelled [FREQUENT_SWIPE_FLICK_FRACTION] of it; anything less springs back. The "In Anki"
 * panel follows the finger at half speed and never opens past [FREQUENT_SWIPE_IN_ANKI_REACH].
 */
export const FREQUENT_SWIPE_ACTIVATE_X = 12;
export const FREQUENT_SWIPE_FAIL_Y = 10;
export const FREQUENT_SWIPE_ACT_FRACTION = 0.4;
export const FREQUENT_SWIPE_FLICK_VELOCITY = 900;
export const FREQUENT_SWIPE_FLICK_FRACTION = 0.2;
export const FREQUENT_SWIPE_IN_ANKI_REACH = 0.25;

/** How far the row sits under a finger that has moved [dx] dp, for the swipes it takes. */
export function frequentSwipeOffset(dx: number, width: number, actions: FrequentSwipeActions): number {
  "worklet";
  if (dx > 0) {
    if (actions.right === "add") return Math.min(dx, width);
    if (actions.right === "inAnki") return Math.min(dx * 0.5, width * FREQUENT_SWIPE_IN_ANKI_REACH);
    return 0;
  }
  return actions.left ? Math.max(dx, -width) : 0;
}

/** Whether the row at [offset] dp is past the point where letting go acts. */
export function frequentSwipeArmed(offset: number, width: number, actions: FrequentSwipeActions): boolean {
  "worklet";
  if (width <= 0) return false;
  if (offset > 0) return actions.right === "add" && offset >= width * FREQUENT_SWIPE_ACT_FRACTION;
  if (offset < 0) return actions.left && -offset >= width * FREQUENT_SWIPE_ACT_FRACTION;
  return false;
}

/** What letting go at [offset] dp, moving at [velocity] dp/s, does. */
export function frequentSwipeOutcome(
  offset: number,
  velocity: number,
  width: number,
  actions: FrequentSwipeActions,
): "add" | "remove" | "none" {
  "worklet";
  if (width <= 0 || offset === 0) return "none";
  const flick =
    Math.abs(velocity) >= FREQUENT_SWIPE_FLICK_VELOCITY &&
    Math.sign(velocity) === Math.sign(offset) &&
    Math.abs(offset) >= width * FREQUENT_SWIPE_FLICK_FRACTION;
  if (!flick && !frequentSwipeArmed(offset, width, actions)) return "none";
  if (offset > 0) return actions.right === "add" ? "add" : "none";
  return actions.left ? "remove" : "none";
}

/**
 * What teaches the swipes right now: the hint line until the reader's first completed swipe, and the
 * one-time peek on the first row — not under reduced motion, and not for a reader who has already
 * swiped. Neither shows before the stored flags are read, or on an empty list.
 */
export function frequentSwipeTips(
  stored: {peekShown: boolean; swiped: boolean} | null,
  rowCount: number,
  reducedMotion: boolean,
): {hint: boolean; peek: boolean} {
  if (stored == null || rowCount === 0) return {hint: false, peek: false};
  return {hint: !stored.swiped, peek: !stored.peekShown && !stored.swiped && !reducedMotion};
}

/**
 * Whether a right swipe just put the word in Anki, so its row leaves the list: the state turned into
 * "done" during this swipe. A failure, an add still under way, or a word that was already done before
 * the swipe keeps the row.
 */
export function leavesAfterAdd(before: FrequentExportKind, after: FrequentExportKind): boolean {
  return after === "done" && before !== "done";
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
