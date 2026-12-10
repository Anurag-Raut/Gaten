/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The in-app update snackbar: the shared [Snackbar] with the update's one action. It is only drawn on
 * a tab's root so it never lies over a review's answer buttons or another pushed page's controls.
 */
import React, {useEffect, useState} from "react";
import {AppState} from "react-native";
import * as UpdateBridge from "../native/GatenUpdate";
import {Snackbar} from "./Snackbar";

const COPY: Record<UpdateBridge.UpdatePrompt, {message: string; action: string}> = {
  available: {message: "New version available", action: "Update"},
  ready: {message: "Update ready", action: "Restart"},
};

function useUpdatePrompt(): UpdateBridge.UpdatePrompt | null {
  const [prompt, setPrompt] = useState<UpdateBridge.UpdatePrompt | null>(null);
  useEffect(() => {
    let live = true;
    let request = 0;
    const read = () => {
      const current = ++request;
      UpdateBridge.getPrompt()
        .then((next) => {
          if (live && current === request) {
            setPrompt(next);
          }
        })
        .catch(() => {
          // No banner is the right answer to a prompt that cannot be read.
        });
    };
    const changes = UpdateBridge.onPromptChanged(read);
    // An event raised while nothing was listening is recovered by reading again on return.
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        read();
      }
    });
    read();
    return () => {
      live = false;
      changes.remove();
      appState.remove();
    };
  }, []);
  return prompt;
}

export function UpdateBanner({visible}: {visible: boolean}) {
  const prompt = useUpdatePrompt();
  if (!visible || prompt === null) {
    return null;
  }
  const {message, action} = COPY[prompt];
  return (
    <Snackbar
      animationKey={prompt}
      message={message}
      action={action}
      onAction={UpdateBridge.accept}
      onDismiss={UpdateBridge.dismiss}
    />
  );
}
