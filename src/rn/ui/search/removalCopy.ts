/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * What the "Remove from Anki" confirmation says, from the removal plan alone: how much goes, which
 * notes, from which decks, and how they were matched. Pure.
 */
import type {RemovableNote, RemovalPlan} from "../../native/GatenAnki";

export interface RemovalCopy {
  title: string;
  body: string;
  /** One line per note that would be deleted. */
  notes: string[];
  footnotes: string[];
  /** Absent when nothing may be deleted, so the confirmation only closes. */
  confirmLabel: string | null;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function noteLine(note: RemovableNote): string {
  const word =
    note.reading && note.reading !== note.expression
      ? `${note.expression}（${note.reading}）`
      : note.expression;
  if (note.decks.length === 0) return word;
  return `${word} · ${note.decks.length === 1 ? "deck" : "decks"} ${note.decks.join(", ")}`;
}

export function removalCopy(plan: RemovalPlan): RemovalCopy {
  if (plan.notes.length === 0) {
    return {
      title: "Can't remove from Anki",
      body: "Anki matched a note whose spelling or reading differs from this word, so Gaten won't delete it. You can delete it in AnkiDroid.",
      notes: [],
      footnotes: [matchLine(plan)],
      confirmLabel: null,
    };
  }
  const cards = plan.notes.reduce((sum, note) => sum + note.cardCount, 0);
  const footnotes = [matchLine(plan)];
  if (plan.userNoteType) {
    footnotes.push("This includes matching notes you made yourself.");
  }
  if (plan.keptMatches > 0) {
    const others = plan.keptMatches === 1 ? "1 other match" : `${plan.keptMatches} other matches`;
    footnotes.push(`${others} with a different spelling or reading will be kept.`);
  }
  return {
    title: "Remove from Anki?",
    body: `This deletes ${count(plan.notes.length, "note")} (${count(cards, "card")}) and the review history. It can't be undone.`,
    notes: plan.notes.map(noteLine),
    footnotes,
    confirmLabel: "Remove",
  };
}

function matchLine(plan: RemovalPlan): string {
  return `Matched by the “${plan.matchField}” field of the “${plan.noteTypeName}” note type, in all decks.`;
}
