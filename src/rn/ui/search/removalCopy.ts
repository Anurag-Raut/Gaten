/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** What the "Remove from Anki" confirmation says, from the removal plan alone: one line. Pure. */
import type {RemovalPlan} from "../../native/GatenAnki";

export interface RemovalCopy {
  title: string;
  body: string;
  /** Absent when nothing may be deleted, so the confirmation only closes. */
  confirmLabel: string | null;
}

export function removalCopy(plan: RemovalPlan): RemovalCopy {
  if (plan.notes.length === 0) {
    return {
      title: "Can't remove from Anki",
      body: "Anki's match is a different word, so Gaten won't delete it.",
      confirmLabel: null,
    };
  }
  const cards = plan.notes.reduce((sum, note) => sum + note.cardCount, 0);
  return {
    title: "Remove from Anki?",
    body:
      plan.notes.length === 1
        ? "Its review history will be deleted too."
        : `${cards} cards and their review history will be deleted.`,
    confirmLabel: "Remove",
  };
}
