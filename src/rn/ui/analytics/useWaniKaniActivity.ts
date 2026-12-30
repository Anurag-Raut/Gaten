/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The account's WaniKani study per day, wherever it was done, as Home's streak and Analytics' study
 * activity read it. The read is local files, never a request, so it is taken whenever the reader comes
 * to a screen that shows it (and back to the app) rather than cached for minutes: a review finished a
 * moment ago is already in it. A read that fails leaves the last answer alone.
 */
import {useEffect, useState} from "react";
import {AppState} from "react-native";
import * as GatenWaniKani from "../../native/GatenWaniKani";
import type {WaniKaniActivity} from "../../native/GatenWaniKani";
import {subscribeLookupProgressChanged} from "../wanikani/lookupProgressEvents";

/**
 * The activity while WaniKani is [connected], read again each time the screen comes to the [focused]
 * front, and each time one of the two syncs that feed it lands: the stats read ([statsFetchedAt]) and
 * the assignment copy. Null before the first read and whenever WaniKani is not connected; a screen
 * that merely loses focus keeps what it had.
 */
export function useWaniKaniActivity(
  connected: boolean,
  focused: boolean,
  statsFetchedAt: number | null
): WaniKaniActivity | null {
  const [activity, setActivity] = useState<WaniKaniActivity | null>(null);

  useEffect(() => {
    if (!connected) {
      setActivity(null);
      return;
    }
    if (!focused) {
      return;
    }
    let cancelled = false;
    const read = () => {
      GatenWaniKani.studyActivity().then(
        (answer) => {
          if (!cancelled) setActivity(answer);
        },
        () => {
          if (!cancelled) setActivity((previous) => previous ?? {perDay: [], knownFrom: null});
        }
      );
    };
    read();
    const unsubscribe = subscribeLookupProgressChanged(read);
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") read();
    });
    return () => {
      cancelled = true;
      unsubscribe();
      subscription.remove();
    };
  }, [connected, focused, statsFetchedAt]);

  return activity;
}
