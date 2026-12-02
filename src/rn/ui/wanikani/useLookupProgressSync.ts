import {useEffect} from "react";
import {AppState} from "react-native";
import * as GatenWaniKani from "../../native/GatenWaniKani";

/** A copy synced more recently than this is not synced again on foreground. */
export const FOREGROUND_SYNC_MAX_AGE_MS = 15 * 60 * 1000;

let inFlight = false;

/**
 * Keeps the copy that lookups are marked from fresh: once at start and each time the app comes to the
 * foreground, with a token connected and the setting on, it asks the device for a delta sync (skipped
 * while the copy is under [FOREGROUND_SYNC_MAX_AGE_MS] old). It runs in the app, in the background of
 * whatever the reader is doing; the lookup overlay never calls it, so a lookup pays nothing for it.
 */
export function useLookupProgressSync(): void {
  useEffect(() => {
    const run = () => {
      if (inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          if (!(await GatenWaniKani.isConfigured())) return;
          if (!(await GatenWaniKani.getLookupProgressEnabled())) return;
          await GatenWaniKani.syncLookupProgress(FOREGROUND_SYNC_MAX_AGE_MS);
        } catch {
          // Offline, rate limited, or rejected: the copy that is there keeps answering.
        } finally {
          inFlight = false;
        }
      })();
    };
    run();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") run();
    });
    return () => subscription.remove();
  }, []);
}
