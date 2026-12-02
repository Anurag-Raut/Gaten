/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Home's week and its daily streak, as pure arithmetic: no React and no bridge, so the rule — which
 * day counts as studied — can be tested without a phone.
 *
 * A day counts as studied when Anki OR the WaniKani ledger has activity on it. The ledger is what
 * Gaten itself sent to WaniKani, so it can say "reviewed" but never "did not review" for a day before
 * its first entry: those days are unknown to it, and an unknown WaniKani day never turns a day that
 * Anki answered into anything but what Anki said. With no ledger — WaniKani not connected, or never
 * read — every day is Anki's alone and the result is the Anki-only streak it always was.
 */
import {ledgerActivity} from "../analytics/model";
import type {WaniKaniLedgerSummary} from "../../native/GatenWaniKani";

/** How many study days Home's week and its streak are drawn from, today first. */
export const STUDY_DAYS = 7;

export interface HomeWeekday {
  key: string;
  /** Local calendar weekday for this position in the week. */
  label: string;
  daysAgo: number;
  active: boolean | null;
  completed: number | null;
  today: boolean;
}

export interface HomeStreakState {
  status: "loading" | "ready" | "unavailable";
  /** Current consecutive study days, capped to the observed seven-day window. */
  days: number | null;
  /** True when all seven observed days are active, so the actual streak may be longer. */
  atLeastSevenDays: boolean;
  /** True when the streak reaches the oldest observed day, so older activity could extend it. */
  capped: boolean;
  /** Monday through Sunday for the local week; future days are null. */
  weekdays: HomeWeekday[];
  /** Cards reviewed today in Anki plus reviews Gaten sent to WaniKani today. */
  completedToday: number | null;
  error: string | null;
  /** True when WaniKani's ledger was part of this streak. */
  includesWaniKani: boolean;
}

/**
 * One day's activity from the two sources. Anki's count and the ledger's are summed when either shows
 * activity; a zero needs Anki's own answer (the ledger's zero is only "none sent through Gaten"); and
 * a day neither source can speak for stays null.
 */
export function combineDay(anki: number | null, wanikani: number | null): number | null {
  const total = (anki ?? 0) + (wanikani ?? 0);
  if (total > 0) return total;
  return anki;
}

function weekday(date: Date): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()];
}

function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Turns Anki's current-to-older study-day counts, and the WaniKani ledger when there is one, into the
 * current calendar week and a bounded streak.
 */
export function makeStreak(
  anki: Array<number | null>,
  ledger: WaniKaniLedgerSummary | null = null,
  now: number = Date.now()
): HomeStreakState {
  const wanikani = ledger == null ? null : ledgerActivity(ledger, now, STUDY_DAYS).activity;
  const daily = anki.map((count, daysAgo) => combineDay(count, wanikani?.[daysAgo]?.cards ?? null));
  const todayCount = daily[0] ?? null;
  const today = new Date(now);
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysSinceMonday = (todayDate.getDay() + 6) % 7;
  const monday = new Date(todayDate);
  monday.setDate(monday.getDate() - daysSinceMonday);
  const weekdays = Array.from({length: 7}, (_, index): HomeWeekday => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    const daysAgo = Math.round((todayDate.getTime() - date.getTime()) / 86_400_000);
    const completed = daysAgo < 0 ? null : daily[daysAgo] ?? null;
    return {
      key: localDateKey(date),
      label: weekday(date),
      daysAgo,
      active: completed == null ? null : completed > 0,
      completed,
      today: daysAgo === 0,
    };
  });
  const includesWaniKani = ledger != null;
  const completeWeek = daily.filter((count): count is number => count != null);
  if (daily.length !== STUDY_DAYS || completeWeek.length !== STUDY_DAYS) {
    return {
      status: "unavailable",
      days: null,
      atLeastSevenDays: false,
      capped: false,
      weekdays,
      completedToday: todayCount,
      error: "Anki could not answer all seven study-day counts",
      includesWaniKani,
    };
  }

  // A streak remains active during today's study day until it ends, even before the first review.
  let index = completeWeek[0] > 0 ? 0 : 1;
  let days = 0;
  while (index < completeWeek.length && completeWeek[index] > 0) {
    days += 1;
    index += 1;
  }
  const capped = days > 0 && index === completeWeek.length;
  return {
    status: "ready",
    days,
    atLeastSevenDays: days >= 7,
    capped,
    weekdays,
    completedToday: todayCount,
    error: null,
    includesWaniKani,
  };
}
