/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Offline kanji details and fallback rows read from the bundled KanjiVG + KANJIDIC2 database.
 * Uses the same flat row grammar, typography roles and tile treatment as the rest of Gaten Ink.
 */
import React, {useEffect, useState} from "react";
import {StyleSheet, Text, View} from "react-native";
import * as GatenKanji from "../../native/GatenKanji";
import type {KanjiComponent, KanjiInfo} from "../../native/GatenKanji";
import {InkIcon} from "../InkIcon";
import {PressableScale} from "../PressableScale";
import {capitaliseGloss} from "../search/meaningList";
import {useTheme} from "../theme";
import {CONTENT_COLUMN, spacing, typeScale} from "../tokens";
import {ReferenceMeanings} from "./ReferenceMeanings";
import {
  FIRST_SECTION_GAP,
  ReferenceSection,
  ReferenceTile,
  ReferenceTileGroup,
} from "./ReferenceText";

export interface KanjiFallbackOption {
  title: string;
  summary: string;
  onPress: () => void;
}

function useKanjiInfo(character: string): {loaded: boolean; info: KanjiInfo | null} {
  const [state, setState] = useState<{key: string; info: KanjiInfo | null}>({
    key: "",
    info: null,
  });

  useEffect(() => {
    let cancelled = false;
    void GatenKanji.lookupInfo(character)
      .then((result) => {
        if (cancelled) return;
        setState({key: character, info: result.status === "available" ? result.info : null});
      })
      .catch(() => {
        if (!cancelled) setState({key: character, info: null});
      });
    return () => {
      cancelled = true;
    };
  }, [character]);

  return {
    loaded: state.key === character,
    info: state.key === character ? state.info : null,
  };
}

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
  const {info} = useKanjiInfo(character);
  if (info == null || info.components.length === 0) return null;

  return (
    <ReferenceSection title="Component breakdown" topGap={topGap}>
      <KanjiComponentTiles components={info.components} flat={flat} />
    </ReferenceSection>
  );
}

/**
 * Flat Ink action rows for switching to another mnemonic source (Remembering the Kanji, WaniKani,
 * or on-demand Gemini generation). Uses the same 60 dp row, 1 dp outlineVariant hairlines and
 * trailing chevron as Settings and the study hubs instead of stacked outlined buttons.
 */
export function KanjiFallbackOptionList({
  title = "Mnemonic",
  options,
  topGap,
}: {
  title?: string;
  options: readonly KanjiFallbackOption[];
  topGap?: number;
}) {
  const {colors} = useTheme();
  if (options.length === 0) return null;

  return (
    <ReferenceSection title={title} topGap={topGap}>
      <View style={{borderTopWidth: 1, borderTopColor: colors.outlineVariant}}>
        {options.map((option) => (
          <View
            key={option.title}
            style={{borderBottomWidth: 1, borderBottomColor: colors.outlineVariant}}
          >
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`${option.title}. ${option.summary}`}
              onPress={option.onPress}
              style={styles.optionRow}
            >
              <View style={styles.optionText}>
                <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>
                  {option.title}
                </Text>
                <Text
                  style={[
                    typeScale.bodySmall,
                    {color: colors.onSurfaceVariant, marginTop: spacing.xs},
                  ]}
                >
                  {option.summary}
                </Text>
              </View>
              <InkIcon name="chevron" size={15} color={colors.fine} />
            </PressableScale>
          </View>
        ))}
      </View>
    </ReferenceSection>
  );
}

/**
 * Full Ink fallback page for a kanji absent from the selected reference: shows the quiet status
 * line, then bundled offline Meaning, Reading and Component breakdown from KANJIDIC2 and KanjiVG,
 * followed by flat Mnemonic source rows.
 */
export function KanjiFallbackView({
  character,
  status,
  options,
  flat = false,
}: {
  character: string;
  status: string;
  options: readonly KanjiFallbackOption[];
  flat?: boolean;
}) {
  const {colors} = useTheme();
  const {loaded, info} = useKanjiInfo(character);
  const meanings = info?.meanings.map(capitaliseGloss) ?? [];
  const onyomi = info?.onyomi ?? [];
  const kunyomi = info?.kunyomi ?? [];
  const components = info?.components ?? [];
  const hasOfflineContent =
    meanings.length > 0 || onyomi.length > 0 || kunyomi.length > 0 || components.length > 0;

  return (
    <View style={CONTENT_COLUMN}>
      <Text style={[typeScale.bodySmall, styles.status, {color: colors.onSurfaceVariant}]}>
        {status}
      </Text>
      {loaded && meanings.length > 0 && (
        <ReferenceSection title="Meaning" topGap={FIRST_SECTION_GAP}>
          <ReferenceMeanings meanings={meanings} />
        </ReferenceSection>
      )}
      {loaded && (onyomi.length > 0 || kunyomi.length > 0) && (
        <ReferenceSection
          title="Reading"
          topGap={meanings.length > 0 ? undefined : FIRST_SECTION_GAP}
        >
          <View style={styles.readingRow}>
            {onyomi.length > 0 && (
              <View style={styles.readingGroup}>
                <Text style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                  On’yomi
                </Text>
                <Text style={[typeScale.readingLine, {color: colors.onSurface}]}>
                  {onyomi.join("・")}
                </Text>
              </View>
            )}
            {kunyomi.length > 0 && (
              <View style={styles.readingGroup}>
                <Text style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                  Kun’yomi
                </Text>
                <Text style={[typeScale.readingLine, {color: colors.onSurface}]}>
                  {kunyomi.join("・")}
                </Text>
              </View>
            )}
          </View>
        </ReferenceSection>
      )}
      {loaded && components.length > 0 && (
        <ReferenceSection
          title="Component breakdown"
          topGap={
            meanings.length > 0 || onyomi.length > 0 || kunyomi.length > 0
              ? undefined
              : FIRST_SECTION_GAP
          }
        >
          <KanjiComponentTiles components={components} flat={flat} />
        </ReferenceSection>
      )}
      <KanjiFallbackOptionList
        options={options}
        topGap={hasOfflineContent ? undefined : spacing.l}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  status: {marginTop: spacing.xs, marginBottom: spacing.xs},
  readingRow: {flexDirection: "row", flexWrap: "wrap", columnGap: spacing.xl, rowGap: spacing.m},
  readingGroup: {gap: spacing.xs, maxWidth: "100%"},
  optionRow: {
    minHeight: 60,
    paddingVertical: spacing.m,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.m,
  },
  optionText: {flex: 1, minWidth: 0},
});
