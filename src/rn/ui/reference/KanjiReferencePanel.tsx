/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * A kanji's page from the reference chosen in Settings. When that reference has no mnemonic for the
 * kanji, its notice offers the other reference (if available) and on-demand Gemini generation.
 * Neither action changes the saved reference setting, and opening a fallback never loops back.
 */
import React, {useEffect, useState} from "react";
import * as GatenKanji from "../../native/GatenKanji";
import * as GatenRtk from "../../native/GatenRtk";
import * as GatenWaniKani from "../../native/GatenWaniKani";
import {useKanjiReferenceSource} from "../kanjiReference";
import {RtkKanjiPanel} from "../rtk/RtkKanjiPanel";
import {WaniKaniPanel} from "../wanikani/WaniKaniPanel";
import {GeminiKanjiPanel} from "./GeminiKanjiPanel";

export function KanjiReferencePanel({
  character,
  showBack = false,
  onBack,
  scrollable = true,
  embedded = false,
  flat = false,
  onRadical,
  onSettings,
  reloadKey = 0,
  children,
}: {
  character: string;
  showBack?: boolean;
  onBack?: () => void;
  scrollable?: boolean;
  embedded?: boolean;
  flat?: boolean;
  onRadical?: (id: number) => void;
  onSettings?: () => void;
  /** @see WaniKaniPanelProps.reloadKey */
  reloadKey?: number;
  /** Drawn under a WaniKani page only: the radical opened from it. */
  children?: React.ReactNode;
}) {
  const source = useKanjiReferenceSource();
  const pageKey = `${source}:${character}`;
  const [offeredFor, setOfferedFor] = useState<string | null>(null);
  const [cachedFor, setCachedFor] = useState<string | null>(null);
  const [view, setView] = useState<{key: string; mode: "other" | "gemini"} | null>(null);

  useEffect(() => {
    let cancelled = false;
    const otherCanAnswer =
      source === "wanikani"
        ? GatenRtk.lookupKanji(character).then((result) => result.status === "available")
        : GatenWaniKani.isConfigured();
    void otherCanAnswer
      .catch(() => false)
      .then((canAnswer) => {
        if (!cancelled) setOfferedFor(canAnswer ? pageKey : null);
      });
    void GatenKanji.getCachedMnemonic(character)
      .then((result) => {
        if (!cancelled) setCachedFor(result.status === "available" ? pageKey : null);
      })
      .catch(() => {
        if (!cancelled) setCachedFor(null);
      });
    return () => {
      cancelled = true;
    };
  }, [source, character, pageKey, reloadKey]);

  const activeMode = view?.key === pageKey ? view.mode : null;
  if (activeMode === "gemini") {
    return (
      <GeminiKanjiPanel
        character={character}
        showBack={showBack}
        onBack={onBack}
        scrollable={scrollable}
        embedded={embedded}
        flat={flat}
        onGenerated={() => setCachedFor(pageKey)}
      />
    );
  }

  const swapped = activeMode === "other";
  const onFallback =
    !swapped && offeredFor === pageKey ? () => setView({key: pageKey, mode: "other"}) : undefined;
  const cached = cachedFor === pageKey;
  const geminiOption = {
    title: cached ? "Gemini mnemonic" : "Generate with Gemini",
    summary: cached
      ? "Saved on this device · opens offline"
      : "Create a meaning and reading mnemonic",
    onPress: () => setView({key: pageKey, mode: "gemini"}),
  };
  const shared = {
    showBack,
    onBack,
    scrollable,
    embedded,
    flat,
    showSource: swapped,
    onFallback,
    geminiOption,
  };

  if ((source === "rtk") !== swapped) {
    return <RtkKanjiPanel character={character} {...shared} />;
  }
  return (
    <>
      <WaniKaniPanel
        target={{kind: "kanji", character}}
        onRadical={onRadical}
        onSettings={onSettings}
        reloadKey={reloadKey}
        {...shared}
      />
      {children}
    </>
  );
}
