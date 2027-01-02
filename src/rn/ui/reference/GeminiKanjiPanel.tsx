/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * On-demand WaniKani-style kanji page generated with the reader's Gemini API key and grounded on
 * the bundled KanjiVG + KANJIDIC2 database. Follows the same Ink layout, typography roles and
 * section rhythm as WaniKaniPanel and RtkKanjiPanel.
 */
import React, {useEffect, useState} from "react";
import {ScrollView, StyleSheet, Text, View, useWindowDimensions} from "react-native";
import * as GatenCaptions from "../../native/GatenCaptions";
import * as GatenKanji from "../../native/GatenKanji";
import type {GeneratedKanjiMnemonic, GenerateMnemonicResult} from "../../native/GatenKanji";
import {Button, Icon, IconButton} from "../components";
import {GeminiApiKeyDialog} from "../GeminiApiKeyDialog";
import {LoadingLine} from "../review/review-ui";
import {useTheme} from "../theme";
import {
  CONTENT_COLUMN,
  contentInsetFor,
  KANJI_LETTERING,
  shape,
  spacing,
  typeScale,
} from "../tokens";
import {KanjiBreakdownSection, KanjiComponentTiles} from "./KanjiBreakdownSection";
import {ReferenceMeanings} from "./ReferenceMeanings";
import {ReferenceNotice} from "./ReferenceNotice";
import {
  FIRST_SECTION_GAP,
  ReferenceBody,
  ReferenceReading,
  ReferenceSection,
  ReferenceSourceLabel,
} from "./ReferenceText";

const GEMINI_KANJI_PRIVACY_NOTE =
  "The kanji and its readings are sent to Google using your API key to generate a mnemonic.";

export interface GeminiKanjiPanelProps {
  character: string;
  showBack?: boolean;
  onBack?: () => void;
  scrollable?: boolean;
  compact?: boolean;
  embedded?: boolean;
  flat?: boolean;
  /** Called once a generated entry is saved so parent state can update its label. */
  onGenerated?: () => void;
}

export function GeminiKanjiPanel({
  character,
  showBack = false,
  onBack,
  scrollable = true,
  compact = false,
  embedded = false,
  flat = false,
  onGenerated,
}: GeminiKanjiPanelProps) {
  const {colors} = useTheme();
  const {width} = useWindowDimensions();

  const [answer, setAnswer] = useState<{
    key: string;
    result: GenerateMnemonicResult | null;
    failure: string | null;
  }>({key: character, result: null, failure: null});
  const [request, setRequest] = useState({key: character, count: 0, refresh: false});

  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  const requestCount = request.key === character ? request.count : 0;
  const refresh = request.key === character ? request.refresh : false;
  const current = answer.key === character ? answer : null;

  useEffect(() => {
    let cancelled = false;
    setAnswer({key: character, result: null, failure: null});
    void GatenKanji.generateMnemonic(character, refresh)
      .then((result) => {
        if (cancelled) return;
        setAnswer({key: character, result, failure: null});
        if (result.status === "available") {
          onGenerated?.();
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not generate a mnemonic right now.";
        setAnswer({key: character, result: null, failure: message});
      });
    return () => {
      cancelled = true;
    };
    // `onGenerated` is a notification callback; do not re-trigger generation when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character, requestCount, refresh]);

  const handleRetry = () => {
    setRequest({key: character, count: requestCount + 1, refresh: false});
  };

  const handleRegenerate = () => {
    setRequest({key: character, count: requestCount + 1, refresh: true});
  };

  const handleSaveKey = (apiKey: string) => {
    if (savingKey) return;
    setSavingKey(true);
    setKeyError(null);
    void GatenCaptions.setGeminiApiKey(apiKey)
      .then(() => {
        setKeyDialogOpen(false);
        setKeyError(null);
        setRequest({key: character, count: requestCount + 1, refresh: false});
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not save the Gemini API key.";
        setKeyError(message);
      })
      .finally(() => {
        setSavingKey(false);
      });
  };

  const mnemonic =
    current?.result?.status === "available" ? current.result.mnemonic : null;
  const loading = current == null || (current.result == null && current.failure == null);

  const body = (
    <View style={[styles.content, {paddingHorizontal: embedded ? 0 : contentInsetFor(width)}]}>
      {loading && <GeminiSkeleton flat={flat} />}
      {!loading && current?.failure != null && (
        <View style={CONTENT_COLUMN}>
          <ReferenceNotice
            message={current.failure}
            actions={[{label: "Retry", onPress: handleRetry}]}
          />
          <KanjiBreakdownSection character={character} flat={flat} />
        </View>
      )}
      {!loading && current?.result?.status === "needsKey" && (
        <View style={CONTENT_COLUMN}>
          <ReferenceNotice
            message={
              flat
                ? `Add a Gemini API key in Settings → Kanji reference to generate a mnemonic for ${character}.`
                : `Add your Gemini API key to generate a mnemonic for ${character}.`
            }
            actions={
              flat
                ? []
                : [
                    {
                      label: "Add Gemini API key",
                      onPress: () => {
                        setKeyError(null);
                        setKeyDialogOpen(true);
                      },
                    },
                  ]
            }
          />
          <KanjiBreakdownSection character={character} flat={flat} />
        </View>
      )}
      {!loading && current?.result?.status === "invalidKey" && (
        <View style={CONTENT_COLUMN}>
          <ReferenceNotice
            message={
              flat
                ? "Google rejected the saved Gemini API key. Update it in Settings → Kanji reference."
                : "Google rejected the saved Gemini API key. Update the key to generate a mnemonic."
            }
            actions={
              flat
                ? []
                : [
                    {
                      label: "Update Gemini API key",
                      onPress: () => {
                        setKeyError(null);
                        setKeyDialogOpen(true);
                      },
                    },
                  ]
            }
          />
          <KanjiBreakdownSection character={character} flat={flat} />
        </View>
      )}
      {mnemonic != null && (
        <GeneratedContent
          mnemonic={mnemonic}
          embedded={embedded}
          flat={flat}
          onRegenerate={handleRegenerate}
        />
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      {!embedded && (
        <View
          style={[
            styles.headerRow,
            !showBack && {...CONTENT_COLUMN, paddingHorizontal: contentInsetFor(width)},
          ]}
        >
          {showBack && onBack && (
            <IconButton
              name="arrow_back"
              accessibilityLabel="Close these details"
              onPress={onBack}
              compact={compact}
              size={compact ? 18 : 20}
            />
          )}
          <Text
            numberOfLines={1}
            style={[styles.heroGlyph, {color: colors.onSurface, flexShrink: 1}]}
          >
            {character}
          </Text>
          {mnemonic != null && (
            <View style={styles.headerActions}>
              <IconButton
                name="refresh"
                accessibilityLabel="Regenerate this mnemonic with Gemini"
                onPress={handleRegenerate}
                compact={compact}
                size={compact ? 18 : 20}
              />
            </View>
          )}
        </View>
      )}
      {scrollable ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
      {keyDialogOpen && (
        <GeminiApiKeyDialog
          saving={savingKey}
          error={keyError}
          privacyNote={GEMINI_KANJI_PRIVACY_NOTE}
          onClearError={() => setKeyError(null)}
          onCancel={() => {
            setKeyDialogOpen(false);
            setKeyError(null);
          }}
          onSave={handleSaveKey}
        />
      )}
    </View>
  );
}

function GeneratedContent({
  mnemonic,
  embedded,
  flat,
  onRegenerate,
}: {
  mnemonic: GeneratedKanjiMnemonic;
  embedded: boolean;
  flat: boolean;
  onRegenerate: () => void;
}) {
  const {colors} = useTheme();
  const primaryKind =
    mnemonic.readingType === "kunyomi"
      ? "kunyomi"
      : mnemonic.readingType === "onyomi"
        ? "onyomi"
        : mnemonic.onyomi.length > 0
          ? "onyomi"
          : "kunyomi";
  const primaryList =
    primaryKind === "kunyomi"
      ? mnemonic.kunyomi.length > 0
        ? mnemonic.kunyomi
        : mnemonic.primaryReading !== ""
          ? [mnemonic.primaryReading]
          : []
      : mnemonic.onyomi.length > 0
        ? mnemonic.onyomi
        : mnemonic.primaryReading !== ""
          ? [mnemonic.primaryReading]
          : [];
  const secondaryKind = primaryKind === "onyomi" ? "kunyomi" : "onyomi";
  const secondaryList = secondaryKind === "onyomi" ? mnemonic.onyomi : mnemonic.kunyomi;
  const hasReading = primaryList.length > 0 || secondaryList.length > 0 || mnemonic.readingMnemonic !== "";

  return (
    <View style={CONTENT_COLUMN}>
      <ReferenceSourceLabel>Generated with Gemini</ReferenceSourceLabel>
      <ReferenceSection title="Meaning" topGap={FIRST_SECTION_GAP}>
        <ReferenceMeanings meanings={mnemonic.meanings} />
        {mnemonic.meaningMnemonic !== "" && (
          <ReferenceBody selectable>{mnemonic.meaningMnemonic}</ReferenceBody>
        )}
      </ReferenceSection>
      {hasReading && (
        <ReferenceSection title="Reading">
          {primaryList.length > 0 && (
            <View style={styles.readingGroup}>
              <Text style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                {primaryKind === "onyomi" ? "On’yomi" : "Kun’yomi"}
              </Text>
              <ReferenceReading readings={primaryList} />
            </View>
          )}
          {secondaryList.length > 0 && (
            <View style={[styles.readingGroup, styles.secondaryReading]}>
              <Text style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                {secondaryKind === "onyomi" ? "On’yomi" : "Kun’yomi"}
              </Text>
              <Text style={[typeScale.bodyMedium, {color: colors.onSurface}]}>
                {secondaryList.join("・")}
              </Text>
            </View>
          )}
          {mnemonic.readingMnemonic !== "" && (
            <ReferenceBody selectable>{mnemonic.readingMnemonic}</ReferenceBody>
          )}
        </ReferenceSection>
      )}
      {mnemonic.components.length > 0 && (
        <ReferenceSection title="Component breakdown">
          <KanjiComponentTiles components={mnemonic.components} flat={flat} />
        </ReferenceSection>
      )}
      <Text style={[typeScale.bodySmall, styles.footnote, {color: colors.onSurfaceVariant}]}>
        Generated with Gemini from KanjiVG and KANJIDIC2 · saved on this device.
      </Text>
      {embedded && (
        <View style={styles.pageActions}>
          <Button
            variant="text"
            label="Regenerate"
            accessibilityLabel="Regenerate this mnemonic with Gemini"
            leading={<Icon name="refresh" size={18} color={colors.accent} />}
            onPress={onRegenerate}
          />
        </View>
      )}
    </View>
  );
}

function GeminiSkeleton({flat}: {flat?: boolean}) {
  const {colors} = useTheme();
  return (
    <View accessibilityLabel="Generating mnemonic with Gemini" style={CONTENT_COLUMN}>
      <LoadingLine text="Generating mnemonic with Gemini" size="medium" />
      <View style={[styles.sectionBlock, styles.sectionGap]}>
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonLabel,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonLine,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonLine,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonTail,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
      </View>
      <View style={[styles.sectionBlock, styles.sectionGap]}>
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonLabel,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonLine,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
        <View
          style={[
            styles.skeletonBlock,
            flat && styles.skeletonBlockFlat,
            styles.skeletonTail,
            {backgroundColor: colors.surfaceVariant},
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  headerRow: {flexDirection: "row", alignItems: "center"},
  headerActions: {flexDirection: "row", marginLeft: "auto"},
  content: {
    flex: 1,
    paddingHorizontal: spacing.contentInset,
    paddingTop: spacing.s,
    paddingBottom: spacing.xl,
  },
  scrollContent: CONTENT_COLUMN,
  heroGlyph: {...typeScale.displaySmall, ...KANJI_LETTERING},
  readingGroup: {gap: spacing.xs},
  secondaryReading: {marginTop: spacing.m},
  footnote: {marginTop: spacing.xl},
  pageActions: {flexDirection: "row", flexWrap: "wrap", gap: spacing.m, paddingTop: spacing.m},
  sectionBlock: {paddingVertical: spacing.s, gap: spacing.xs},
  sectionGap: {marginTop: spacing.l},
  skeletonBlock: {borderRadius: shape.small},
  skeletonBlockFlat: {borderRadius: 0},
  skeletonLabel: {width: 72, height: 14},
  skeletonLine: {height: 14},
  skeletonTail: {width: 160, height: 14},
});
