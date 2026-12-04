/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * A focused dictionary entry with expandable spellings, ending in the Anki action as the content's
 * own last item — reached by scrolling the entry it belongs to, never a bar pinned to the screen's
 * bottom (the lookup sheet reads the same way). The entry is resolved by id from the shared search
 * store so a restored route never carries stale result data.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useFocusEffect} from "@react-navigation/native";
import {Button, Icon, distinctIdeographs} from "../components";
import {Collapsible, DisclosureChevron} from "../Collapsible";
import {ReferenceSection, ReferenceValue} from "../reference/ReferenceText";
import {PressableScale, heldTone} from "../PressableScale";
import {ScreenHeader} from "../ScreenHeader";
import {kanjiReferenceLabel, showKanjiStrip, useKanjiReferenceSource} from "../kanjiReference";
import {useTheme, type ThemeColors} from "../theme";
import {CONTENT_COLUMN, contentInsetFor, KANJI_LETTERING, shape, spacing, typeScale} from "../tokens";
import {displayHeadword, type SearchResult} from "../../native/GatenDict";
import {BusySpinner, LoadingLine} from "../review/review-ui";
import * as GatenAnki from "../../native/GatenAnki";
import type {AnkiDeckResult} from "../../native/GatenAnki";
import * as GatenDict from "../../native/GatenDict";
import * as GatenWaniKani from "../../native/GatenWaniKani";
import {MEANING_COLLAPSE_ABOVE, MEANING_PREVIEW_SENSES, splitParentheticals, splitSense} from "./meaningList";
import {hitFor, useSearchState} from "./searchStore";
import {SEARCHING_NOTICE_TITLE, SearchNotice} from "./SearchScreen";
import {ProgressLine, ProgressPips} from "../wanikani/LookupProgressMark";
import {describeWithProgress, lookupRequests, requestKey, showsMark, type LookupProgress} from "../wanikani/lookupProgressModel";
import {useLookupProgress} from "../wanikani/useLookupProgress";
import {RemoveFromAnkiConfirm} from "./RemoveFromAnkiConfirm";
import {useAnkiExport, type AnkiExport, type ExportState} from "./useAnkiExport";

export interface SearchWordScreenProps {
  entryId: number;
  onBack: () => void;
  onOpenKanji: (character: string) => void;
}

/** Section boundaries: the muted ink at a third, so they read apart from the row rules' hairline. */
function sectionRule(colors: ThemeColors): string {
  return `${colors.onSurfaceVariant}52`;
}

export function SearchWordScreen({entryId, onBack, onOpenKanji}: SearchWordScreenProps) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const inset = contentInsetFor(width);
  const state = useSearchState();
  const hit = useMemo(() => hitFor(entryId), [state.hits, entryId]);
  const anki = useAnkiExport();
  const exportState = anki.exportFor(entryId);
  // AddToAnkiBar draws nothing unless AnkiDroid is ready, and the in-flow case must not double its gap.
  const ankiBarPresent = anki.ankiStatus === "ready";
  const recordedEntryId = useRef<number | null>(null);
  // The WaniKani kanji section is only there when WaniKani can answer for it, so the token's
  // presence is read here rather than assumed. It is stored or forgotten on the WaniKani settings
  // page, which this screen returns from, so reading on arrival covers every way it changes.
  const [wanikaniConfigured, setWanikaniConfigured] = useState(false);
  // Which reference a tap opens. RTK needs no account, so its tiles show even when no token is
  // stored; WaniKani's still need one, exactly as before.
  const kanjiReference = useKanjiReferenceSource();

  // Save a lookup and refresh Anki's duplicate state whenever the reader returns to this entry.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void GatenWaniKani.isConfigured().then((configured) => {
        if (!cancelled) setWanikaniConfigured(configured);
      });
      const entry = hitFor(entryId);
      if (entry) {
        if (recordedEntryId.current !== entry.id) {
          recordedEntryId.current = entry.id;
          void GatenDict.rememberLookup(entry).catch((error: unknown) => {
            recordedEntryId.current = null;
            console.warn("Could not save the recent word lookup", error);
          });
        }
        void anki.prepareExport(entry);
      }
      return () => {
        cancelled = true;
      };
    }, [entryId]),
  );

  if (!hit) {
    return (
      <View style={[styles.root, {backgroundColor: colors.background}]}>
        <WordAppBar onBack={onBack} />
        {/* The notice draws no inset of its own and does not scroll, so this scroller carries the
            screen inset — the same one the entry's own content uses — and keeps a long failure
            message reachable. */}
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          style={styles.body}
          contentContainerStyle={[styles.scrollContent, {paddingHorizontal: inset}]}
        >
          {state.status === "searching" ? (
            <SearchNotice spin title={SEARCHING_NOTICE_TITLE} />
          ) : (
            <SearchNotice
              title="This entry is no longer in the results"
              body="The search was run again and no longer has it. Go back for the results you have."
            />
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.root, {backgroundColor: colors.background}]}>
      <WordAppBar onBack={onBack} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={styles.body}
        contentContainerStyle={[
          styles.scrollContent,
          // The in-flow bar supplies the last gap when it draws; when AnkiDroid is not connected it
          // draws nothing, so the scroller pads for the screen edge itself.
          {paddingHorizontal: inset, paddingBottom: ankiBarPresent ? 0 : insets.bottom + spacing.xl},
        ]}
      >
        <HeadwordSection hit={hit} />
        <MeaningSection key={hit.id} glosses={hit.glosses} partsOfSpeech={hit.pos} />
        <OtherSpellingsRow primary={displayHeadword(hit)} spellings={hit.kanji} />
        {showKanjiStrip(kanjiReference, wanikaniConfigured) && (
          <WordKanjiSection
            label={kanjiReferenceLabel(kanjiReference)}
            characters={distinctIdeographs(displayHeadword(hit))}
            onOpenKanji={onOpenKanji}
          />
        )}
        <ExampleSentencesSection term={displayHeadword(hit)} />
        {/* The Anki action ends the entry's content, so the reader scrolls to it with the entry it
            belongs to, drawn as the entry's own last section: its rule, row and action share the
            section grid the sections above it use. */}
        <AddToAnkiBar entry={hit} anki={anki} exportState={exportState} />
      </ScrollView>
    </View>
  );
}

function WordAppBar({onBack}: {onBack: () => void}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{paddingTop: insets.top}}>
      <ScreenHeader title="Word details" onBack={onBack} bordered />
    </View>
  );
}

export function HeadwordSection({hit}: {hit: SearchResult}) {
  const {colors} = useTheme();
  const headword = displayHeadword(hit);
  const readings = hit.kana.filter((reading) => reading !== headword);
  // Where the headword stands on the connected WaniKani account, from the device's local copy: the
  // first frame has no mark, and a kana-only or unmatched word never gets one.
  const requests = useMemo(() => lookupRequests(headword), [headword]);
  const progress = useLookupProgress(requests);
  const headwordProgress = progress.items.get(requestKey({kind: "word", text: headword}))?.progress;
  const posSummary = hit.pos[0]
    ? compactPartOfSpeech(hit.pos[0]).split(" / ")[0].replace(/s$/i, "")
    : null;

  return (
    <View style={[styles.headwordSection, {borderBottomColor: sectionRule(colors)}]}>
      {/* The headword is the page's anchor: the same role the Anki answer and the lookup sheet's
          entry wear, so a word does not change size as the reader moves between them. */}
      <Text style={[typeScale.displayMedium, {color: colors.onSurface}]}>{headword}</Text>
      {headwordProgress != null && <ProgressLine progress={headwordProgress} />}
      {readings.length > 0 && (
        <Text
          style={[typeScale.readingLine, {color: colors.onSurfaceVariant, marginTop: spacing.s}]}
        >
          {readings.join("・")}
        </Text>
      )}
      {(hit.common || posSummary) && (
        <Text style={[styles.metadata, {color: colors.onSurfaceVariant}]}>
          {hit.common ? "Common" : null}
          {hit.common && posSummary ? " · " : null}
          {posSummary && <Text style={{color: colors.primary}}>{posSummary}</Text>}
        </Text>
      )}
    </View>
  );
}

/**
 * The meanings as a tidy list: one row per sense, the sense's first synonym as the row's lead in
 * the reader's accent, its other synonyms as a bulleted sub-list under that lead, and any
 * parenthetical note inside a gloss dimmed in place. A parenthetical is a remark about the meaning,
 * not the meaning, so it reads quieter without being moved out of the sentence it belongs to.
 *
 * Rows are numbered, and the sense count is stated, only when the entry has more than one sense: a
 * single-sense word is its own definition, so it drops the number and the indent with it. Up to
 * four senses show in full; a longer list shows the first three and puts the rest behind the toggle
 * that ends the list.
 */
export function MeaningSection({glosses, partsOfSpeech}: {
  glosses: string[];
  partsOfSpeech: string[];
}) {
  const {colors} = useTheme();
  const [expanded, setExpanded] = useState(false);
  // A sense the bridge left blank has no lines to show, so it is not a row — and not counted by the
  // count or the toggle, which count what the section actually lists.
  const senses = glosses.map(splitSense).filter((synonyms) => synonyms.length > 0);
  // The count and the number column answer the same question, so they share one answer.
  const numbered = senses.length > 1;
  const collapsible = senses.length > MEANING_COLLAPSE_ABOVE;
  const toggleLabel = expanded
    ? "Show fewer"
    : `Show ${senses.length - MEANING_PREVIEW_SENSES} more meanings`;
  const meaningRows = senses.map((synonyms, senseIndex) => (
    <View
      key={`sense-${senseIndex}`}
      accessible
      // The row reads as one statement: its number when it has one, then the synonyms as the
      // dictionary joins them.
      accessibilityLabel={numbered ? `${senseIndex + 1}. ${synonyms.join(", ")}` : synonyms.join(", ")}
      style={[
        styles.meaningRow,
        // The heading already separates the list from what is above it, so only the rows after the
        // first carry a hairline.
        senseIndex === 0
          ? styles.meaningRowFirst
          : {borderTopWidth: 1, borderTopColor: colors.outlineVariant},
      ]}
    >
      {numbered && (
        <Text
          style={[typeScale.labelMedium, styles.meaningNumber, {color: colors.onSurfaceVariant}]}
        >
          {senseIndex + 1}
        </Text>
      )}
      <View style={styles.meaningContent}>
        {/* The first synonym is the row's value, drawn in the accent as every meaning in the app
            is; the others are the dictionary's alternatives to it, so they sit under it. */}
        <ReferenceValue style={numbered ? styles.meaningLeadNumbered : undefined}>
          {meaningRuns(capitaliseGloss(synonyms[0]), colors)}
        </ReferenceValue>
        {synonyms.length > 1 && (
          <View style={styles.meaningSynonyms}>
            {synonyms.slice(1).map((synonym, synonymIndex) => (
              <View key={`${senseIndex}-${synonymIndex}`} style={styles.meaningSynonym}>
                <View style={[styles.meaningBullet, {backgroundColor: `${colors.primary}80`}]} />
                <Text
                  style={[
                    typeScale.bodyMedium,
                    styles.meaningSynonymText,
                    {color: colors.onSurface},
                  ]}
                >
                  {meaningRuns(synonym, colors)}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  ));
  return (
    <View style={[styles.meaningSection, {borderBottomColor: sectionRule(colors)}]}>
      {/* The section's own heading row: `ReferenceSection`'s title, with the sense count beside it
          when there is more than one sense to count. */}
      <View style={styles.meaningHeader}>
        <Text
          accessibilityRole="header"
          style={[typeScale.labelMedium, {color: colors.onSurfaceVariant}]}
        >
          Meanings
        </Text>
        {numbered && (
          <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
            {`${senses.length} meanings`}
          </Text>
        )}
      </View>
      {senses.length === 0 ? (
        <Text
          style={[typeScale.bodyMedium, styles.meaningFallback, {color: colors.onSurfaceVariant}]}
        >
          The dictionary has no gloss for this entry.
        </Text>
      ) : (
        <>
          {/* Four senses or fewer show whole; only a longer list is worth opening. */}
          {collapsible ? meaningRows.slice(0, MEANING_PREVIEW_SENSES) : meaningRows}
          {collapsible && (
            <Collapsible expanded={expanded}>
              {meaningRows.slice(MEANING_PREVIEW_SENSES)}
            </Collapsible>
          )}
        </>
      )}
      {collapsible && (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          accessibilityState={{expanded}}
          onPress={() => setExpanded((value) => !value)}
          style={[styles.meaningToggle, {borderTopColor: colors.outlineVariant}]}
        >
          <Text style={[typeScale.labelLarge, styles.meaningToggleLabel, {color: colors.onSurface}]}>
            {toggleLabel}
          </Text>
          <DisclosureChevron expanded={expanded} color={colors.onSurface} size={18} />
        </PressableScale>
      )}
      {partsOfSpeech.length > 0 && (
        <ReferenceSection title="Part of speech" topGap={spacing.l}>
          <Text
            style={[
              typeScale.bodyMedium,
              styles.partsOfSpeechValue,
              {color: colors.onSurfaceVariant},
            ]}
          >
            {partsOfSpeech.join(" / ")}
          </Text>
        </ReferenceSection>
      )}
    </View>
  );
}

/**
 * One gloss line as spans: its plain text, and each parenthetical note dimmed and taken back to
 * normal weight in place — "To go to and from" stays bold in the accent, "(a place)" turns quiet.
 */
function meaningRuns(text: string, colors: ThemeColors): React.ReactNode {
  return splitParentheticals(text).map((run, index) => (
    <Text
      key={index}
      style={run.note ? [styles.meaningNote, {color: colors.onSurfaceVariant}] : undefined}
    >
      {run.text}
    </Text>
  ));
}

/** The dictionary states senses in lower case; each is presented as its own line, as before. */
function capitaliseGloss(gloss: string): string {
  return gloss.length > 0 ? `${gloss[0].toUpperCase()}${gloss.slice(1)}` : gloss;
}

function compactPartOfSpeech(label: string): string {
  const shortLabel = label.split("(")[0].trim();
  return /^expressions?$/i.test(shortLabel) ? "Expression / phrase" : shortLabel;
}

export function OtherSpellingsRow({primary, spellings}: {primary: string; spellings: string[]}) {
  const {colors} = useTheme();
  const [expanded, setExpanded] = useState(false);
  const alternatives = [...new Set(spellings.filter((spelling) => spelling !== primary))];
  if (alternatives.length === 0) return null;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Other spellings, ${alternatives.length} variants`}
      accessibilityHint={expanded ? "Collapse other spellings" : "Expand other spellings"}
      accessibilityState={{expanded}}
      onPress={() => setExpanded((value) => !value)}
      style={[styles.spellingsRow, {borderBottomColor: sectionRule(colors)}]}
    >
      <View style={styles.detailRowContent}>
        <Text style={[typeScale.labelLarge, styles.detailLabel, {color: colors.onSurface}]}>
          Other spellings
        </Text>
        <View style={styles.spellingsSummary}>
          <Text style={[typeScale.labelLarge, {color: colors.onSurface}]}>
            {alternatives.length} {alternatives.length === 1 ? "variant" : "variants"}
          </Text>
          <DisclosureChevron expanded={expanded} size={20} color={colors.onSurfaceVariant} />
        </View>
      </View>
      {/* One row per spelling: a list the eye can count, not variants strung together with a dot. */}
      <Collapsible expanded={expanded}>
        <View style={styles.alternatives}>
          {alternatives.map((spelling, index) => (
            <View
              key={spelling}
              style={[
                styles.alternativeRow,
                index > 0
                  ? {borderTopWidth: 1, borderTopColor: colors.outlineVariant}
                  : null,
              ]}
            >
              <Text style={[typeScale.bodyMedium, {color: colors.onSurface}]}>{spelling}</Text>
            </View>
          ))}
        </View>
      </Collapsible>
    </PressableScale>
  );
}

/** The pips along a tile's foot; nothing for a subject that is locked, unknown, or not yet answered. */
function TileMark({progress}: {progress: LookupProgress | undefined}) {
  if (progress == null || !showsMark(progress)) return null;
  return (
    <View pointerEvents="none" style={{position: "absolute", bottom: 4, left: 0, right: 0, alignItems: "center"}}>
      <ProgressPips progress={progress} size={4} gap={2} />
    </View>
  );
}

export function WordKanjiSection({
  characters,
  label = "WaniKani kanji",
  onOpenKanji,
  flat = false,
}: {
  characters: string[];
  /** The selected reference's name: WaniKani's kanji, or Remembering the Kanji. */
  label?: string;
  onOpenKanji: (character: string) => void;
  /** The hosted tree already paints the surface: the tiles keep their size but drop their box. */
  flat?: boolean;
}) {
  const {colors} = useTheme();
  const requests = useMemo(() => lookupRequests(null, characters), [characters.join("")]);
  const progress = useLookupProgress(requests);
  if (characters.length === 0) return null;

  return (
    <View style={[styles.kanjiSection, {borderBottomColor: sectionRule(colors)}]}>
      <View style={styles.kanjiHeading}>
        <Text accessibilityRole="header" style={[typeScale.titleSmall, {color: colors.onSurface}]}>
          {label}
        </Text>
        <Text style={[typeScale.bodyMedium, {color: colors.onSurfaceVariant}]}>
          {characters.length} {characters.length === 1 ? "character" : "characters"}
        </Text>
      </View>
      <View style={styles.kanjiTiles}>
        {characters.map((character) => (
          <PressableScale
            key={character}
            accessibilityRole="button"
            accessibilityLabel={describeWithProgress(
              `${label} details for ${character}`,
              progress.items.get(requestKey({kind: "kanji", text: character}))?.progress,
            )}
            accessibilityHint="Opens the kanji details"
            onPress={() => onOpenKanji(character)}
            style={[
              styles.kanjiTile,
              flat
                ? [styles.kanjiTileFlat, {borderColor: colors.outlineVariant}]
                : {
                    backgroundColor: colors.surfaceVariant,
                    borderColor: colors.outlineVariant,
                  },
            ]}
          >
            <Text style={[typeScale.displaySmall, KANJI_LETTERING, {color: colors.onSurface}]}>
              {character}
            </Text>
            <TileMark progress={progress.items.get(requestKey({kind: "kanji", text: character}))?.progress} />
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

/**
 * The bundled Tanaka Corpus's sentences for `term`, shortest first — read from the on-device
 * corpus, never the network. The word detail page and the lookup sheet's entry both render this,
 * so the overlay offers the same detail as the full page. Three states: the lookup is unanswered
 * (a muted line, not an empty section), no sentence carries the word, or the sentences themselves.
 */
export function ExampleSentencesSection({
  term,
  boxed = false,
}: {
  term: string;
  /** Draws the list inside an outlined box, rows split by hairlines (the lookup sheet). */
  boxed?: boolean;
}) {
  const {colors} = useTheme();
  const [examples, setExamples] = useState<GatenDict.SentenceExample[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setExamples(null);
    setFailed(false);
    if (term.length === 0) {
      setExamples([]);
      return;
    }
    void GatenDict.lookupExamples(term)
      .then((found) => {
        if (!cancelled) setExamples(found);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFailed(true);
          console.warn("Could not read example sentences", error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [term]);

  return (
    <View style={[styles.examplesSection, {borderBottomColor: sectionRule(colors)}]}>
      <Text accessibilityRole="header" style={[typeScale.titleSmall, {color: colors.onSurface}]}>
        Example sentences
      </Text>
      {failed ? (
        // A read failure is not an empty corpus: it says so, and what to do, rather than claiming
        // the word has no examples.
        <Text style={[typeScale.bodyMedium, styles.examplesState, {color: colors.error}]}>
          Could not read example sentences. Reopen the word to try again.
        </Text>
      ) : examples === null ? (
        <LoadingLine text="Finding examples" size="medium" style={styles.examplesState} />
      ) : examples.length === 0 ? (
        <Text style={[typeScale.bodyMedium, styles.examplesState, {color: colors.onSurfaceVariant}]}>
          No example sentences found for this word.
        </Text>
      ) : (
        <View
          style={[
            styles.examplesList,
            boxed && [styles.examplesBox, {borderColor: colors.outlineVariant}],
          ]}
        >
          {examples.map((example, index) => (
            <View
              key={`${index}-${example.japanese}`}
              style={[
                styles.exampleRow,
                boxed && styles.exampleRowBoxed,
                index > 0 && {borderTopWidth: 1, borderTopColor: colors.outlineVariant},
              ]}
            >
              <Text style={[typeScale.bodyLarge, {color: colors.onSurface}]}>{example.japanese}</Text>
              <Text
                style={[typeScale.bodySmall, styles.exampleEnglish, {color: colors.onSurfaceVariant}]}
              >
                {example.english}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** Renders the export deck picker and the Add or Remove action, preserving export and deck-save states. */
export function AddToAnkiBar({
  entry,
  anki,
  exportState,
  onInlineConfirmLayout,
}: {
  entry: SearchResult;
  anki: AnkiExport;
  exportState: ExportState;
  /**
   * Given by a host that cannot raise a dialog — the lookup sheet lives in a service window, which
   * a Modal cannot attach to — so the removal confirmation is drawn in place of the button; called
   * once it is laid out, for the host to bring it into view.
   */
  onInlineConfirmLayout?: () => void;
}) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  // The deck list is read when the row is opened, not on every render: AnkiDroid's provider is the
  // only source, and the reader may never touch the control.
  const [deckOpen, setDeckOpen] = useState(false);
  const [decks, setDecks] = useState<AnkiDeckResult[] | null>(null);
  const [deckLoadFailed, setDeckLoadFailed] = useState(false);
  const [deckSaving, setDeckSaving] = useState(false);
  const [deckError, setDeckError] = useState<string | null>(null);

  // The Anki action belongs to a connected AnkiDroid only: without database access there is
  // nothing to add to and no fallback to offer, so the whole section stays out of the way rather
  // than leaving an orphaned deck row or empty space behind.
  if (anki.ankiStatus !== "ready") return null;

  const removing = exportState.kind === "removing";
  const busy = exportState.kind === "checking" || exportState.kind === "busy" || removing;
  const enabled = exportState.kind === "idle" || exportState.kind === "failed";
  const celebrating = anki.celebrating === entry.id;
  // A word that is in Anki trades the add action for removal, once the "Added ✓" cue has passed.
  const removable = removing || (exportState.kind === "done" && !celebrating);
  const confirm = exportState.kind === "done" ? exportState.confirm : undefined;
  const inline = onInlineConfirmLayout != null;
  // An export in flight owns the saved configuration, so the deck cannot be moved under it.
  const deckLocked = deckSaving || busy || confirm != null;

  /**
   * Read AnkiDroid's decks. A failure is reported and leaves the list unread, so the next open
   * reads again instead of showing an empty collection.
   */
  const loadDecks = () => {
    setDeckLoadFailed(false);
    void GatenAnki.decks()
      .then((list) => setDecks(list))
      .catch(() => setDeckLoadFailed(true));
  };

  /** Open or close the deck list, reading AnkiDroid's decks the first time it is opened. */
  const toggleDeckList = () => {
    if (deckLocked) return;
    const next = !deckOpen;
    setDeckOpen(next);
    if (next && decks === null) {
      loadDecks();
    }
  };

  /**
   * Move the export destination: everything but the deck name is kept, and the button is re-judged
   * against the new deck — `prepareExport` re-reads the saved configuration — so a word already in
   * that deck says so before Add is offered again. Add is held while the write is in flight, so a
   * tap can never export into the deck the reader is leaving.
   */
  const chooseDeck = async (deckName: string) => {
    setDeckOpen(false);
    if (deckLocked || deckName === anki.ankiSettings.deckName) return;
    setDeckSaving(true);
    setDeckError(null);
    try {
      const refused = await GatenAnki.savePreferences({...anki.ankiSettings, deckName});
      if (refused) {
        setDeckError("Anki didn't accept that deck.");
        return;
      }
      await anki.refreshAnkiStatus();
      await anki.prepareExport(entry);
    } catch {
      setDeckError("Could not save the deck.");
    } finally {
      setDeckSaving(false);
    }
  };

  return (
    // The entry's last section. It draws no rule of its own: the section above always ends on one
    // (Meanings is unconditional), and the deck row keeps the page's detail-row height and padding,
    // so it sits on the same rhythm as the rows above it. The 24 dp under the action, above the
    // bottom inset, keep the button off the screen's edge.
    <View style={{paddingBottom: insets.bottom + spacing.xl}}>
      {/* The callers already inset this content: Word details pads its scroller by the page inset,
          and the lookup sheet's entry content carries the same inset inside its capped panel. The
          section adds no horizontal padding of its own, so its rule, rows and action share the one
          page grid. */}
      <View style={styles.ankiContent}>
        {/* The row and its list are one group: the list discloses the row, so the section's gap
            belongs between the group and the action, not on both sides of a collapsed list. */}
        <View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`Anki deck: ${anki.ankiSettings.deckName}`}
            accessibilityHint="Changes the deck new cards are added to"
            accessibilityState={{expanded: deckOpen, disabled: deckLocked}}
            disabled={deckLocked}
            onPress={toggleDeckList}
            style={styles.deckRow}
          >
            <Icon name="library_books" size={20} color={colors.onSurfaceVariant} />
            <Text style={[typeScale.bodyMedium, styles.deckLabel, {color: colors.onSurfaceVariant}]}>
              Deck
            </Text>
            <View style={styles.deckValue}>
              <Text style={[typeScale.labelLarge, styles.deckName, {color: colors.onSurface}]}>
                {anki.ankiSettings.deckName}
              </Text>
              {/* 16 dp, the label's own size: at 20 the glyph read taller than the deck name it
                  discloses. The row keeps its 48 dp target — only the glyph is smaller. */}
              <DisclosureChevron expanded={deckOpen} size={16} color={colors.onSurfaceVariant} />
            </View>
          </PressableScale>
          {/* Measured while clipped and animated open and closed, the way the entry's own
              disclosures are, so the section grows instead of jumping; collapsed it takes no touches
              and stays out of the accessibility tree. Bounded, so a collection with many decks
              cannot push the action out of the sheet. */}
          <Collapsible expanded={deckOpen}>
            <ScrollView
              style={styles.deckList}
              contentContainerStyle={styles.deckListContent}
              // This list can sit inside the entry's own scroller (the lookup sheet's section is the
              // content's last item in both orientations). Android needs nested scrolling enabled on
              // the inner list or it swallows the drag over the list and the entry never scrolls.
              // Inert where the list is not nested, which is Home.
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
            >
              {deckLoadFailed ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading Anki decks"
                  onPress={loadDecks}
                  style={styles.deckOption}
                >
                  <Text style={[typeScale.bodyMedium, styles.deckOptionName, {color: colors.error}]}>
                    Could not read Anki decks. Try again.
                  </Text>
                </PressableScale>
              ) : decks === null ? (
                <LoadingLine text="Reading Anki decks" size="medium" style={styles.deckNote} />
              ) : decks.length === 0 ? (
                <Text
                  style={[typeScale.bodyMedium, styles.deckNote, {color: colors.onSurfaceVariant}]}
                >
                  Anki has no decks to choose from.
                </Text>
              ) : (
                decks.map((deck) => (
                  <PressableScale
                    key={deck.id}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: deck.name === anki.ankiSettings.deckName,
                      disabled: deckLocked,
                    }}
                    disabled={deckLocked}
                    onPress={() => void chooseDeck(deck.name)}
                    style={styles.deckOption}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        typeScale.bodyMedium,
                        styles.deckOptionName,
                        {color: colors.onSurface},
                      ]}
                    >
                      {deck.name}
                    </Text>
                    {deck.name === anki.ankiSettings.deckName && (
                      <Icon name="check" size={18} color={colors.primary} />
                    )}
                  </PressableScale>
                ))
              )}
            </ScrollView>
          </Collapsible>
        </View>
        {confirm != null && inline ? (
          <View onLayout={onInlineConfirmLayout}>
            <RemoveFromAnkiConfirm
              inline
              plan={confirm}
              onCancel={() => anki.cancelRemoval(entry.id)}
              onConfirm={() => void anki.confirmRemoval(entry)}
            />
          </View>
        ) : removable ? (
          // Outlined in the error ink under a trash glyph, so it never reads as the filled Add.
          // Keyed apart from Add, so none of its animated press fill is carried over to this surface.
          <Button
            key="remove"
            fullWidth
            variant="destructive"
            disabled={removing || deckSaving}
            surfaceWhileDisabled={removing}
            label={removing ? undefined : "Remove from Anki"}
            accessibilityLabel={removing ? "Contacting Anki" : "Remove from Anki"}
            accessibilityHint="Asks before deleting the card and its review history"
            leading={(ink) =>
              removing ? <BusySpinner size={20} color={ink} /> : <Icon name="delete" size={18} color={ink} />
            }
            onPress={() => void anki.requestRemoval(entry)}
          />
        ) : (
        <Button
          key="add"
          fullWidth
          disabled={!enabled || deckSaving}
          label={busy ? undefined : celebrating ? "Added ✓" : "Add to Anki"}
          // Scale down while held and back up on release, alongside the held tone and click haptic.
          pressScale={{
            from: colors.actionPrimary,
            to: heldTone(colors.actionPrimary, colors.onActionPrimary),
          }}
          leading={
            busy ? (
              <BusySpinner size={20} color={colors.onActionPrimary} />
            ) : enabled ? (
              <Icon name="add" size={18} color={colors.onActionPrimary} />
            ) : null
          }
          onPress={() => void anki.addToAnki(entry)}
        />
        )}
        {confirm != null && !inline && (
          <RemoveFromAnkiConfirm
            plan={confirm}
            onCancel={() => anki.cancelRemoval(entry.id)}
            onConfirm={() => void anki.confirmRemoval(entry)}
          />
        )}
        {deckError !== null && (
          <Text style={[typeScale.bodyMedium, {color: colors.error}]}>{deckError}</Text>
        )}
        {exportState.kind === "failed" && (
          <Text style={[typeScale.bodyMedium, {color: colors.error}]}>{exportState.message}</Text>
        )}
        {exportState.kind === "done" && exportState.removeError != null && (
          <Text style={[typeScale.bodyMedium, {color: colors.error}]}>{exportState.removeError}</Text>
        )}
      </View>
    </View>
  );
}

/** The meaning list's bullet, in dp: a dot centred on the first line of the synonym beside it. */
const MEANING_BULLET_SIZE = 5;

const styles = StyleSheet.create({
  root: {flex: 1},
  body: {flex: 1},
  scrollContent: {...CONTENT_COLUMN, paddingTop: spacing.xl, paddingBottom: spacing.xl},
  headwordSection: {paddingBottom: spacing.xl, borderBottomWidth: 1},
  metadata: {...typeScale.bodyMedium, marginTop: spacing.m},
  meaningSection: {paddingVertical: spacing.l, borderBottomWidth: 1},
  // The heading row: `ReferenceSection`'s title, with the sense count beside it on the same baseline.
  meaningHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: spacing.s,
    marginBottom: spacing.m,
  },
  // A sense: a hairline over every row (the first one included), then the number and the content
  // side by side. The 14 dp rhythm is the list's own, between the spacing scale's 12 and 16.
  meaningRow: {flexDirection: "row", gap: 14, paddingVertical: 12},
  // The first row hangs straight off the heading, with no rule between them.
  meaningRowFirst: {paddingTop: 0},
  // The number column: a fixed gutter so every lead starts on the same edge, the digits set on the
  // line's own baseline rather than its box.
  meaningNumber: {width: 20, paddingTop: 3, fontVariant: ["tabular-nums"]},
  // The content column shrinks instead of widening the row. React Native has no `overflow-wrap`, so
  // a long gloss wraps inside this column rather than pushing past the section's edge.
  meaningContent: {flex: 1, minWidth: 0},
  // The lead of a numbered row: the value role's semi-bold at titleLarge's smaller size, so a lead
  // reads at one weight whether the entry has one sense or many.
  meaningLeadNumbered: {...typeScale.titleLarge, fontWeight: typeScale.valueLarge.fontWeight},
  // A parenthetical note is a remark, so it goes back to the body weight under a bold lead.
  meaningNote: {fontWeight: typeScale.bodyMedium.fontWeight},
  meaningSynonyms: {marginTop: 6},
  // A synonym and its dot, centred on the first line of the text rather than on the wrapped block.
  meaningSynonym: {flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 3},
  meaningBullet: {
    width: MEANING_BULLET_SIZE,
    height: MEANING_BULLET_SIZE,
    borderRadius: MEANING_BULLET_SIZE,
    marginTop: (typeScale.bodyMedium.lineHeight - MEANING_BULLET_SIZE) / 2,
  },
  meaningSynonymText: {flex: 1, minWidth: 0},
  // The toggle ends the list: its own hairline, then the label and its chevron centred in a 48 dp
  // row.
  meaningToggle: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.s,
    borderTopWidth: 1,
  },
  meaningToggleLabel: {flexShrink: 1},
  partsOfSpeechValue: {marginTop: spacing.xs},
  meaningFallback: {marginTop: spacing.m},
  detailLabel: {flex: 1},
  spellingsRow: {borderBottomWidth: 1},
  detailRowContent: {
    minHeight: 58,
    paddingVertical: spacing.l,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.m,
  },
  spellingsSummary: {flexDirection: "row", alignItems: "center", gap: spacing.xs},
  alternatives: {paddingBottom: spacing.l},
  alternativeRow: {minHeight: 40, justifyContent: "center", paddingVertical: spacing.s},
  // Ends on the section rule like the sections above, so the entry's last boundary is drawn once by
  // whichever section is last.
  kanjiSection: {paddingVertical: spacing.xl, borderBottomWidth: 1},
  kanjiHeading: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.s},
  kanjiTiles: {flexDirection: "row", flexWrap: "wrap", gap: spacing.m, marginTop: spacing.m},
  kanjiTile: {
    width: 58,
    height: 58,
    borderRadius: shape.empty,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  // Flat, the tile keeps its 58 dp target and glyph but paints no fill of its own: the host's
  // surface shows through and only the outline marks each character as a tappable tile.
  kanjiTileFlat: {backgroundColor: "transparent"},
  examplesSection: {paddingVertical: spacing.l, borderBottomWidth: 1},
  examplesState: {marginTop: spacing.m},
  examplesList: {marginTop: spacing.s},
  exampleRow: {paddingVertical: spacing.l},
  examplesBox: {borderWidth: 1, borderRadius: shape.empty, overflow: "hidden", marginTop: spacing.m},
  exampleRowBoxed: {paddingHorizontal: spacing.l},
  exampleEnglish: {marginTop: spacing.xs},
  // The section's own rhythm is the detail rows' (`detailRowContent`): the same 58 dp box with the
  // same vertical padding, so the deck row does not carry air the rows above it do not.
  ankiContent: {...CONTENT_COLUMN, gap: spacing.s},
  deckRow: {minHeight: 58, paddingVertical: spacing.l, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.m},
  deckLabel: {flex: 1},
  deckValue: {flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1},
  deckName: {flexShrink: 1, textAlign: "right"},
  deckList: {maxHeight: 216},
  deckListContent: {paddingVertical: spacing.xs},
  deckOption: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.m,
    paddingHorizontal: spacing.s,
  },
  deckOptionName: {flexShrink: 1},
  deckNote: {paddingVertical: spacing.s, paddingHorizontal: spacing.s},
});
