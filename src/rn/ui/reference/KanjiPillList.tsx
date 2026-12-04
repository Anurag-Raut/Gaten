/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The kanji of a word as pills, the same on the word page, the lookup sheet and the Anki answer:
 * the character, its meaning in the selected reference, and where it stands on the connected
 * WaniKani account. The caller owns the heading and what a tap opens.
 */
import React, { useMemo } from "react";
import { useKanjiReferenceSource } from "../kanjiReference";
import { ProgressPips } from "../wanikani/LookupProgressMark";
import { describeWithProgress, lookupRequests, requestKey, showsMark } from "../wanikani/lookupProgressModel";
import { useLookupProgress } from "../wanikani/useLookupProgress";
import { kanjiPillAccessibilityLabel } from "./kanji-meanings";
import { ReferenceTile, ReferenceTileGroup } from "./ReferenceText";
import { useKanjiMeanings } from "./useKanjiMeanings";

export function KanjiPillList({
  characters,
  selected,
  flat = false,
  onSelect,
  showProgress = true,
}: {
  characters: string[];
  /** Given by a caller whose pills open in place: the open character, or null for none. */
  selected?: string | null;
  /** The hosted tree already paints the surface: the pills keep their size but drop their box. */
  flat?: boolean;
  onSelect: (character: string) => void;
  showProgress?: boolean;
}) {
  const source = useKanjiReferenceSource();
  const meanings = useKanjiMeanings(characters, source);
  const requests = useMemo(
    () => lookupRequests(null, showProgress ? characters : []),
    [characters.join(""), showProgress],
  );
  const progress = useLookupProgress(requests);
  if (characters.length === 0) return null;

  return (
    <ReferenceTileGroup>
      {characters.map((character) => {
        const meaning = meanings.get(character) ?? null;
        const itemProgress = progress.items.get(requestKey({ kind: "kanji", text: character }))?.progress;
        const showPips = itemProgress != null && showsMark(itemProgress);
        return (
          <ReferenceTile
            key={character}
            glyph={character}
            name={meaning}
            flat={flat}
            selected={selected === undefined ? undefined : character === selected}
            accessory={showPips ? <ProgressPips progress={itemProgress} size={4} gap={2} /> : undefined}
            accessibilityLabel={describeWithProgress(
              kanjiPillAccessibilityLabel(character, meaning),
              itemProgress,
            )}
            accessibilityHint="Opens the kanji details"
            onPress={() => onSelect(character)}
          />
        );
      })}
    </ReferenceTileGroup>
  );
}
