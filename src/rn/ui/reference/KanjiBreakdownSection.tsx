/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Offline kanji component breakdown read from the bundled KanjiVG + KANJIDIC2 database.
 * Uses the same tile grammar as WaniKani's Radical composition section.
 */
import React, {useEffect, useState} from "react";
import * as GatenKanji from "../../native/GatenKanji";
import type {KanjiComponent} from "../../native/GatenKanji";
import {capitaliseGloss} from "../search/meaningList";
import {ReferenceSection, ReferenceTile, ReferenceTileGroup} from "./ReferenceText";

export function KanjiComponentTiles({
  components,
  flat = false,
}: {
  components: readonly KanjiComponent[];
  flat?: boolean;
}) {
  return (
    <ReferenceTileGroup>
      {components.map((component) => (
        <ReferenceTile
          key={component.glyph}
          glyph={component.glyph}
          name={component.name !== "" ? capitaliseGloss(component.name) : null}
          flat={flat}
        />
      ))}
    </ReferenceTileGroup>
  );
}

export function KanjiBreakdownSection({
  character,
  flat = false,
  topGap,
}: {
  character: string;
  flat?: boolean;
  topGap?: number;
}) {
  const [state, setState] = useState<{key: string; components: KanjiComponent[]}>({
    key: character,
    components: [],
  });

  useEffect(() => {
    let cancelled = false;
    void GatenKanji.lookupInfo(character)
      .then((result) => {
        if (cancelled) return;
        const components = result.status === "available" ? result.info.components : [];
        setState({key: character, components});
      })
      .catch(() => {
        if (!cancelled) setState({key: character, components: []});
      });
    return () => {
      cancelled = true;
    };
  }, [character]);

  const components = state.key === character ? state.components : [];
  if (components.length === 0) return null;

  return (
    <ReferenceSection title="Component breakdown" topGap={topGap}>
      <KanjiComponentTiles components={components} flat={flat} />
    </ReferenceSection>
  );
}
