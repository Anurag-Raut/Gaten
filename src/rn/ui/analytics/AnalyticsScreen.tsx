/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Analytics: one page over the two services the reader studies with, in the order the questions come
 * — how consistent am I (Study activity), is the collection maturing (Anki), where is the curriculum
 * (WaniKani), how are my answers going (Accuracy), how long is a level taking (Level progress). There
 * is no source switcher: the sections are the page, and each one names its own source and scope in
 * its meta line.
 *
 * There are no cards. Hierarchy is whitespace, 1 dp rules and type size; a chart sits on the page
 * with no frame around it, and the numbers that belong to a chart sit beside it rather than in a tile.
 *
 * Home already answers "what is due now", so this page never repeats it: no due counts, no streak, no
 * service rows. Every figure here is a summary the reader cannot get from the review screens.
 *
 * The screen is presentational. The numbers come from `useAnkiStats` and `useWaniKaniStats`, both
 * cached at module scope, and nothing here writes to either service. Four rules hold everywhere: a
 * figure a source did not answer is an em dash, never a zero; a day the source would not answer is an
 * outlined cell, never an empty one; one source's failure never blanks another source's sections; and a
 * source that cannot be read is named once — in its own section, with the one action that fixes it —
 * while the sections that read it draw a motif and a line of their own instead of repeating the action.
 */
import React, {useCallback, useMemo, useState} from "react";
import {Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import type {SharedValue} from "react-native-reanimated";
import {useIsFocused} from "@react-navigation/native";
import {BOTTOM_BAR_HEIGHT, CONTENT_COLUMN, contentInsetFor, shape, spacing, typeScale} from "../tokens";
import {Icon, StatusDot} from "../components";
import {PressableScale} from "../PressableScale";
import {TabHeading} from "../TabHeading";
import {SegmentedControl} from "../SegmentedControl";
import {useTheme} from "../theme";
import {
  AnalyticsEmpty,
  AnalyticsSection,
  AnimatedValueText,
  HeatmapPager,
  InlineUnavailable,
  MetricPair,
  SourceUnavailable,
  useAnalyticsEntrance,
  type SourceTone,
} from "./ink";
import {
  ISOMETRIC_HEATMAP_ASPECT,
  IsometricHeatmap,
  SOURCE_TONE,
  sourcePalettes,
} from "./isometric";
import {AnswerBar, DeckChart, FigureColumns, RidgeChart, solidHeights} from "./solids";
import {useWaniKaniActivity} from "./useWaniKaniActivity";
import {
  AccuracyArt,
  AnkiConnectionArt,
  LevelProgressArt,
  StudyActivityArt,
  WaniKaniConnectionArt,
  type Artwork,
} from "./illustrations";
import {
  accuracyOf,
  activeDaysCaption,
  activeStages,
  activityCountCaption,
  medianLevelDays,
  collectionTotal,
  daysOnLevel,
  formatCount,
  heatmap,
  HEATMAP_PAGES,
  levelDurations,
  overallAccuracy,
  subjectAccuracies,
  waniKaniDays,
  type HeatmapGrid,
} from "./model";
import {
  ANKI_ACTIVITY_DAYS,
  useAnkiOlderActivity,
  useAnkiStats,
  type AnkiStatsFailure,
  type AnkiStatsSnapshot,
  type AnkiStatsState,
} from "./useAnkiStats";
import {useWaniKaniStats, type WaniKaniStatsState} from "./useWaniKaniStats";
import * as Anki from "../../native/GatenAnki";
import {BrandTile, BusySpinner} from "../review/review-ui";
import {downloadAnkiDroid} from "../anki/anki-actions";
import * as GatenPlatform from "../../native/GatenPlatform";
import type {WaniKaniStatsSnapshot} from "../../native/GatenWaniKani";
import type {SettingsPageName} from "../navigation";

/**
 * How a dependent section reads its source's failure. `empty` means the source simply has nothing yet
 * and the section's own sentence stands; the rest are the design's wording for a source that failed,
 * is waiting for a permission, or is offline.
 */
type Downstream = "empty" | "error" | "permission" | "offline";

const DOWNSTREAM_MESSAGES: Record<Exclude<Downstream, "empty">, string> = {
  error: "Unavailable until the read succeeds.",
  permission: "Waiting for permission.",
  offline: "Unavailable while offline.",
};

/** What a source still being read says in the sections that depend on it. */
const DOWNSTREAM_LOADING = "Loading source data";

/** Which of AnkiDroid's own fixes a failure needs. */
type AnkiFix = "install" | "grant" | "open" | "settings" | "retry";

/**
 * What each reason AnkiDroid's numbers are missing says, how it is marked, which action clears it, and
 * what the sections that read AnkiDroid say meanwhile. `Install` opens the store page and `Grant
 * access` asks for the collection permission: both happen outside a read, so neither is cleared by
 * reading again.
 */
const ANKI_FAILURES: Record<
  AnkiStatsFailure,
  {tone: SourceTone; title: string; detail: string; downstream: Downstream; fix: AnkiFix}
> = {
  NOT_INSTALLED: {
    tone: "neutral",
    title: "Anki is not installed.",
    detail: "Open the Anki installation flow.",
    downstream: "empty",
    fix: "install",
  },
  PERMISSION: {
    tone: "neutral",
    title: "Anki access needed.",
    detail: "Allow Gaten to read collection statistics.",
    downstream: "permission",
    fix: "grant",
  },
  NOT_SET_UP: {
    tone: "neutral",
    title: "Anki has no collection yet.",
    detail: "Open Anki once to create it.",
    downstream: "empty",
    fix: "open",
  },
  NOT_FOUND: {
    tone: "error",
    title: "The deck Gaten reads is no longer in the collection.",
    detail: "Choose the deck again in Anki settings.",
    downstream: "error",
    fix: "settings",
  },
  MALFORMED: {
    tone: "error",
    title: "Could not read collection.",
    detail: "The last attempt failed.",
    downstream: "error",
    fix: "retry",
  },
  PROVIDER: {
    tone: "error",
    title: "Could not read collection.",
    detail: "The last attempt failed.",
    downstream: "error",
    fix: "retry",
  },
};

/** Runs one of the page's own openers, and says so when the device took nothing. */
function openOrSay(opened: Promise<boolean>, failure: string) {
  void opened
    .then((done) => {
      if (!done) {
        void GatenPlatform.toast(failure);
      }
    })
    .catch(() => {
      void GatenPlatform.toast(failure);
    });
}

/**
 * Asks for AnkiDroid's own collection permission — the request the review screen makes — and reads the
 * numbers again once it is granted.
 */
function grantAnkiAccess(refresh: () => void) {
  void Anki.requestPermission()
    .then((granted) => {
      if (granted) {
        refresh();
        return;
      }
      void GatenPlatform.toast("Anki access was not granted");
    })
    .catch(() => {
      void GatenPlatform.toast("Could not ask for Anki access");
    });
}

/** The action each of AnkiDroid's fixes offers, built from the page's own callbacks. */
function ankiAction(
  fix: AnkiFix,
  anki: AnkiStatsState,
  onOpenSettings: (page: SettingsPageName) => void
): {label: string; onPress: () => void} {
  switch (fix) {
    case "install":
      return {
        label: "Install",
        onPress: downloadAnkiDroid,
      };
    case "grant":
      return {label: "Grant access", onPress: () => grantAnkiAccess(anki.refresh)};
    case "open":
      return {
        label: "Open Anki",
        onPress: () => openOrSay(Anki.openAnkiDroid(), "Could not open Anki"),
      };
    case "settings":
      return {label: "Anki settings", onPress: () => onOpenSettings("anki")};
    case "retry":
      return {label: "Try again", onPress: anki.refresh};
  }
}

/**
 * How a source that cannot be read is shown: the tone of its mark, its message and supporting line, the
 * one action that clears it, and what the sections that read it say meanwhile.
 */
type SourceFailure = {
  tone: SourceTone;
  title: string;
  detail: string;
  downstream: Downstream;
  action?: {label: string; onPress: () => void};
};

/**
 * One source, as a section can draw it: its numbers, a read still on its way, or the presentation of why
 * there are none. The three are separate states rather than a nullable value because they mean three
 * different things, and only the third is allowed to talk about a missing service.
 */
type SourceRead<T> =
  | {state: "loading"}
  | {state: "ready"; data: T}
  | {state: "gone"; failure: SourceFailure};

/**
 * AnkiDroid's read as the sections need it. A read that has not answered yet is `loading`, and only a
 * read that has settled with nothing to show is `gone` — so "not connected" is never said on the
 * strength of a question that is simply still open.
 */
function ankiRead(
  anki: AnkiStatsState,
  onOpenSettings: (page: SettingsPageName) => void
): SourceRead<AnkiStatsSnapshot> {
  if (anki.data != null) {
    return {state: "ready", data: anki.data};
  }
  if (anki.status === "loading") {
    return {state: "loading"};
  }
  const failure = ANKI_FAILURES[anki.failure ?? "PROVIDER"];
  return {
    state: "gone",
    failure: {...failure, action: ankiAction(failure.fix, anki, onOpenSettings)},
  };
}

/** WaniKani's read as the sections need it, with the token states spoken in the reader's terms. */
function waniKaniRead(
  wanikani: WaniKaniStatsState,
  refresh: () => void,
  onOpenSettings: (page: SettingsPageName) => void
): SourceRead<WaniKaniStatsSnapshot> {
  if (wanikani.snapshot != null) {
    return {state: "ready", data: wanikani.snapshot};
  }
  if (wanikani.status === "loading" || wanikani.status === "idle") {
    return {state: "loading"};
  }
  if (wanikani.status === "needsToken" || wanikani.status === "authRejected") {
    const rejected = wanikani.status === "authRejected";
    return {
      state: "gone",
      failure: {
        tone: "neutral",
        title: rejected ? "WaniKani refused the stored token." : "Not connected",
        detail: rejected ? "Connect again with a new token." : "Connect to see WaniKani progress.",
        downstream: "empty",
        action: {
          label: rejected ? "Connect again" : "Connect",
          onPress: () => onOpenSettings("wanikani"),
        },
      },
    };
  }
  // A device that really is offline is the one failure WaniKani names as such, so it is the only one
  // allowed to say "offline"; everything else reads as a failed read. A rate limit is a wait, and the
  // wait is why the reader is not offered a retry that would do nothing.
  if (wanikani.failure === "OFFLINE") {
    return {
      state: "gone",
      failure: {
        tone: "warning",
        title: "You are offline.",
        detail: "Internet is required for WaniKani.",
        downstream: "offline",
        action: {label: "Reconnect", onPress: refresh},
      },
    };
  }
  if (wanikani.retryAfterSeconds != null) {
    return {
      state: "gone",
      failure: {
        tone: "warning",
        title: `WaniKani asked for a ${wanikani.retryAfterSeconds}s wait.`,
        detail: "Refresh after the wait to load your numbers.",
        downstream: "error",
      },
    };
  }
  return {
    state: "gone",
    failure: {
      tone: "error",
      title: wanikani.message ?? "Could not load WaniKani.",
      detail: "Check the connection and retry.",
      downstream: "error",
      action: {label: "Try again", onPress: refresh},
    },
  };
}

/**
 * The heading, and the one control on the page: the refresh mark, which carries the read's
 * in-flight state in its own colour. The mark is bare, the way Home's header mark is — no fill, no
 * frame, just the glyph inside its own touch target.
 */
function Header({busy, onRefresh}: {busy: boolean; onRefresh: () => void}) {
  const {colors} = useTheme();
  return (
    <View style={styles.header}>
      <View style={styles.headerRow}>
        <TabHeading label="Analytics" color={colors.onSurface} style={styles.headerHeading} />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Refresh the numbers"
          accessibilityState={{busy, disabled: busy}}
          onPress={onRefresh}
          style={styles.refresh}
        >
          {busy ? <BusySpinner size={22} /> : <Icon name="refresh" size={24} color={colors.accent} />}
        </PressableScale>
      </View>
    </View>
  );
}

/**
 * What a source's own section shows while it has no numbers: the design's motif, its state's mark, and
 * the one action that fixes it. Used by the two source sections only, so a failure is stated once — the
 * sections that read the same source draw a line of their own instead. A read that answered draws its
 * numbers in the section itself.
 */
function SourceState({
  read,
  art,
  loadingTitle,
  loadingDetail,
  loadingMinHeight,
}: {
  read: SourceRead<unknown>;
  art: React.ComponentType<Artwork>;
  loadingTitle: string;
  loadingDetail: string;
  loadingMinHeight?: number;
}) {
  if (read.state === "ready") {
    return null;
  }
  if (read.state === "loading") {
    return (
      <SourceUnavailable
        art={art}
        busy
        title={loadingTitle}
        detail={loadingDetail}
        minHeight={loadingMinHeight}
      />
    );
  }
  return (
    <SourceUnavailable
      art={art}
      minHeight={loadingMinHeight}
      tone={read.failure.tone}
      title={read.failure.title}
      detail={read.failure.detail}
      action={read.failure.action}
    />
  );
}

/**
 * The one line a section shows in place of its numbers when its source has none: the design's wording
 * for a source that is still reading, refused or offline, and the section's own sentence when the source
 * simply has nothing to show yet.
 */
function downstreamMessage(read: SourceRead<unknown>, empty: string): string {
  if (read.state === "loading") {
    return DOWNSTREAM_LOADING;
  }
  if (read.state === "gone" && read.failure.downstream !== "empty") {
    return DOWNSTREAM_MESSAGES[read.failure.downstream];
  }
  return empty;
}

/** One source's twelve weeks above the landscape, keyed by the tone its blocks wear. */
function ActivityTotal({
  name,
  unit,
  grid,
  color,
  swatch,
}: {
  name: string;
  unit: HeatmapGrid["unit"];
  grid: HeatmapGrid | null;
  /** The source's own colour: for its figure, and for its blocks in the landscape. */
  color: string;
  swatch: string;
}) {
  const {colors} = useTheme();
  return (
    <View accessible style={styles.activityTotal}>
      <View style={styles.activityName}>
        <View style={[styles.activitySwatch, {backgroundColor: swatch}]} />
        <Text style={[typeScale.labelMedium, {color: colors.onSurface}]}>{name}</Text>
      </View>
      <View style={styles.figure}>
        <Text style={[typeScale.homeCount, {color}]}>{formatCount(grid?.cards ?? null)}</Text>
        <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
          {activityCountCaption(unit, grid?.cards ?? null)}
        </Text>
      </View>
      <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
        {formatCount(grid?.activeDays ?? null)} {activeDaysCaption(grid?.activeDays ?? null)}
      </Text>
    </View>
  );
}

type Service = "anki" | "wanikani";
type ActivitySource = "all" | Service;

const SERVICE_OPTIONS: {value: Service; label: string}[] = [
  {value: "anki", label: "Anki"},
  {value: "wanikani", label: "WaniKani"},
];

/** A service's collection, opened by the row Home gives that service: mark, name, state and figure. */
function ServiceCollection({
  service,
  title,
  status,
  read,
  figure,
  entrance,
  children,
}: {
  service: Service;
  title: string;
  status: string;
  read: SourceRead<unknown>;
  figure: {value: number; label: string} | null;
  entrance: SharedValue<number>;
  children: React.ReactNode;
}) {
  const {colors} = useTheme();
  return (
    <View style={styles.serviceSection}>
      <View style={styles.serviceHeader}>
        <BrandTile brand={service} size={37} radius={shape.brandTile} />
        <View style={styles.serviceTitles}>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, {color: colors.onSurface}]}>{title}</Text>
          {read.state !== "gone" && (
            <View style={styles.serviceStatus}>
              <StatusDot tone={read.state === "ready" ? "connected" : "neutral"} />
              <Text style={[typeScale.bodySmall, {flexShrink: 1, color: colors.onSurfaceVariant}]}>
                {read.state === "ready" ? status : "Checking"}
              </Text>
            </View>
          )}
        </View>
        {figure != null && (
          <View accessible style={styles.figure}>
            <AnimatedValueText
              value={formatCount(figure.value)}
              count={{value: figure.value, decimals: 0}}
              entrance={entrance}
              style={[typeScale.homeCount, {color: colors.accent}]}
            />
            <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>{figure.label}</Text>
          </View>
        )}
      </View>
      {children}
    </View>
  );
}

/** The quiet sentence under a section's numbers, in the page's own muted ink. */
function Note({children}: {children: React.ReactNode}) {
  const {colors} = useTheme();
  return <Text style={[styles.note, {color: colors.onSurfaceVariant}]}>{children}</Text>;
}

/**
 * The page. `onOpenSettingsPage` is the shell's own way to a settings page: the actions on the
 * unavailable lines hand the reader to the page that owns the token or the grant, and coming back
 * reads the numbers again.
 */
export function AnalyticsScreen({
  onOpenSettingsPage,
}: {
  onOpenSettingsPage?: (page: SettingsPageName) => void;
}) {
  const {colors, dark} = useTheme();
  const insets = useSafeAreaInsets();
  const {width, fontScale} = useWindowDimensions();
  const heights = solidHeights(width - 2 * contentInsetFor(width), fontScale);
  const focused = useIsFocused();
  const anki = useAnkiStats(focused);
  const wanikani = useWaniKaniStats();
  const [activitySource, setActivitySource] = useState<ActivitySource>("all");
  const [chosenService, setChosenService] = useState<Service | null>(null);
  const [selectedDayAgo, setSelectedDayAgo] = useState<number | null>(null);
  // How many twelve-week pages back the paired heatmaps are turned; 0 ends today.
  const [activityPage, setActivityPage] = useState(0);

  const openSettings = useCallback(
    (page: SettingsPageName) => {
      onOpenSettingsPage?.(page);
    },
    [onOpenSettingsPage]
  );

  const dismiss = () => setSelectedDayAgo(null);

  const ankiState = ankiRead(anki, openSettings);
  const wkState = waniKaniRead(wanikani, wanikani.refresh, openSettings);

  const refresh = () => {
    anki.refresh();
    wanikani.refresh();
  };

  const busy = anki.refreshing || wanikani.status === "refreshing" || wanikani.status === "loading";

  const ankiData = ankiState.state === "ready" ? ankiState.data : null;
  const wkData = wkState.state === "ready" ? wkState.data : null;
  // The entry sweep starts once per source, when the page is actually in view and that source has
  // answered. A refresh, a tap, the freshness clock or a text-size change never restarts it, and a
  // section that mounts after the sweep is already at its final value.
  const ankiEntrance = useAnalyticsEntrance(focused && ankiData != null);
  const wkEntrance = useAnalyticsEntrance(focused && wkData != null);
  const waniKaniActivity = useWaniKaniActivity(wkData != null, focused, wkData?.fetchedAt ?? null);
  const now = useMemo(
    () => Date.now(),
    // Re-sample wall clock when fresh data arrives, focus returns, or the reader turns a page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ankiData?.updatedAt, wkData?.fetchedAt, waniKaniActivity, focused, activityPage]
  );

  // A read that could not be brought up to date still has numbers on screen. Those are marked once, at
  // the foot of the page — a cached figure never pretends to be fresh.
  const stale: string[] = [];
  if (anki.data != null && anki.failure != null) {
    stale.push("The last Anki read did not finish.");
  }
  if (wanikani.snapshot != null && wanikani.stale) {
    stale.push(
      wanikani.retryAfterSeconds != null
        ? `WaniKani asked for a ${wanikani.retryAfterSeconds}s wait.`
        : "WaniKani could not be brought up to date."
    );
  }

  // --- Study activity -------------------------------------------------------
  const olderAnki = useAnkiOlderActivity(ankiData != null ? activityPage : 0, ankiData);
  const ankiPageBusy = ankiData != null && olderAnki == null;
  const ankiGrid = useMemo(
    () =>
      ankiData != null
        ? heatmap(olderAnki == null ? [] : [...ankiData.activity, ...olderAnki], now, "cards", activityPage)
        : null,
    [ankiData, olderAnki, now, activityPage]
  );
  const wkGrid = useMemo(
    () =>
      wkData != null && waniKaniActivity != null
        ? heatmap(
            waniKaniDays(waniKaniActivity, now, ANKI_ACTIVITY_DAYS * (activityPage + 1)),
            now,
            "subjects",
            activityPage
          )
        : null,
    [wkData, waniKaniActivity, now, activityPage]
  );
  const ankiActivityLoading = ankiState.state === "loading";
  const wkActivityLoading =
    wkState.state === "loading" || (wkData != null && waniKaniActivity == null);
  const showAnkiPlot = ankiGrid != null || ankiActivityLoading;
  const showWkPlot = wkGrid != null || wkActivityLoading;
  const bothPlots = showAnkiPlot && showWkPlot;
  const ankiPlotted = showAnkiPlot && !(bothPlots && activitySource === "wanikani");
  const wkPlotted = showWkPlot && !(bothPlots && activitySource === "anki");

  const activityRange = useMemo(
    () => ankiGrid?.range ?? wkGrid?.range ?? heatmap([], now, "cards", activityPage).range,
    [ankiGrid?.range, wkGrid?.range, now, activityPage]
  );
  const sources = sourcePalettes(colors.accent, colors.background, dark);

  // --- Anki -----------------------------------------------------------------
  const collection = ankiData?.collection ?? null;
  const collectionCounts =
    collection != null &&
    collection.new != null &&
    collection.learning != null &&
    collection.young != null &&
    collection.mature != null
      ? {
          new: collection.new,
          learning: collection.learning,
          young: collection.young,
          mature: collection.mature,
        }
      : null;
  const totalCards = collectionTotal(
    collection ?? {new: null, learning: null, young: null, mature: null}
  );
  const active = activeStages(wkData?.stages ?? []);
  // Until the reader picks one, the deck is Anki's, unless only WaniKani has something to show.
  const service =
    chosenService ?? (ankiState.state === "gone" && wkState.state !== "gone" ? "wanikani" : "anki");
  const activeSubjects = active.length ? active.reduce((sum, stage) => sum + stage.count, 0) : null;
  const activityEntrance = useAnalyticsEntrance(focused && (ankiGrid != null || wkGrid != null));

  // --- Accuracy -------------------------------------------------------------
  // `?? null` on both reads because a cache written by an older build carries neither field: the
  // sections then say the read is unavailable rather than drawing a zero.
  const recall = wkData?.recall ?? null;
  const overall = overallAccuracy(recall);
  const meaning = accuracyOf(recall?.meaning ?? null);
  const reading = accuracyOf(recall?.reading ?? null);
  const subjects = subjectAccuracies(recall?.bySubject ?? null);

  // --- Level progress -------------------------------------------------------
  const history = wkData?.levelHistory ?? null;
  const level = wkData?.level ?? null;
  const measured = history != null && level != null;
  const levelRows = useMemo(
    () => (measured ? levelDurations(history, now, level) : []),
    [measured, history, now, level]
  );
  const medianDays = useMemo(
    () => (measured ? medianLevelDays(history, now, level) : null),
    [measured, history, now, level]
  );
  const levelDays = useMemo(
    () => (measured ? daysOnLevel(history, now, level) : null),
    [measured, history, now, level]
  );
  return (
    <View style={[styles.root, {backgroundColor: colors.background}]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={{marginTop: insets.top}}
        contentContainerStyle={[
          styles.content,
          {
            paddingHorizontal: contentInsetFor(width),
            paddingBottom: BOTTOM_BAR_HEIGHT + insets.bottom + spacing.l,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* The whole page is one quiet press target so a tap on blank content clears the chart
            highlights and the open day. It is not a control: it adds no accessibility node and no ink,
            and a tap on a chart, a legend key, a day or the refresh button handles its own press
            first — the scroll cancels this press as soon as the finger moves. */}
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          onPress={dismiss}
          style={styles.contentDismiss}
        >
        <Header busy={busy} onRefresh={refresh} />

        <AnalyticsSection
          title="Collection"
          action={
            <SegmentedControl<Service>
              accessibilityLabel="Collection in"
              options={SERVICE_OPTIONS}
              value={service}
              onSelect={setChosenService}
            />
          }
          first
        >
          {service === "anki" ? (
            <ServiceCollection
              service="anki"
              title="Anki"
              read={ankiState}
              status={totalCards == null ? "Collection" : `${formatCount(totalCards)} cards`}
              figure={collectionCounts && {value: collectionCounts.mature, label: "mature"}}
              entrance={ankiEntrance}
            >
              {ankiData == null ? (
                <SourceState read={ankiState} art={AnkiConnectionArt} loadingTitle="Checking Anki"
                  loadingDetail="Checking collection access." loadingMinHeight={heights.ankiDeck} />
              ) : collectionCounts == null ? (
                <InlineUnavailable>Anki would not answer the card-state searches.</InlineUnavailable>
              ) : (
                <DeckChart
                  name="anki"
                  layers={[
                    {key: "new", label: "New", count: collectionCounts.new, strength: 0.24},
                    {key: "learning", label: "Learning", count: collectionCounts.learning, strength: 0.5},
                    {key: "young", label: "Young", count: collectionCounts.young, strength: 0.74},
                    {key: "mature", label: "Mature", count: collectionCounts.mature, strength: 1},
                  ].map((layer) => ({...layer, text: formatCount(layer.count)}))}
                  entrance={ankiEntrance}
                />
              )}
            </ServiceCollection>
          ) : (
            <ServiceCollection
              service="wanikani"
              title="WaniKani"
              read={wkState}
              status={activeSubjects == null ? "Progress" : `${formatCount(activeSubjects)} active subjects`}
              figure={
                wkData && {
                  value: wkData.level,
                  label: wkData.maxLevelGranted > 0 ? `of ${wkData.maxLevelGranted} levels` : "level",
                }
              }
              entrance={wkEntrance}
            >
              {wkData == null ? (
                <SourceState read={wkState} art={WaniKaniConnectionArt} loadingTitle="Connecting"
                  loadingDetail="Checking your WaniKani account." loadingMinHeight={heights.waniKaniDeck} />
              ) : activeSubjects == null ? (
                <InlineUnavailable>WaniKani answered no SRS stages.</InlineUnavailable>
              ) : (
                <DeckChart
                  name="wanikani"
                  layers={active.map((stage, index) => ({
                    ...stage,
                    text: formatCount(stage.count),
                    strength: 0.24 + (0.76 * index) / Math.max(1, active.length - 1),
                  }))}
                  entrance={wkEntrance}
                />
              )}
            </ServiceCollection>
          )}
        </AnalyticsSection>

        <AnalyticsSection
          title="Study activity"
          meta={bothPlots ? null : "12 weeks"}
          action={
            bothPlots && (
              <SegmentedControl<ActivitySource>
                accessibilityLabel="Study activity from"
                options={[{value: "all", label: "All"}, ...SERVICE_OPTIONS]}
                value={activitySource}
                onSelect={setActivitySource}
              />
            )
          }
        >
          {!showAnkiPlot && !showWkPlot ? (
            <AnalyticsEmpty
              art={StudyActivityArt}
              message={
                ankiState.state === "gone" && ankiState.failure.downstream !== "empty"
                  ? downstreamMessage(ankiState, "Study history will appear here.")
                  : downstreamMessage(wkState, "Study history will appear here.")
              }
            />
          ) : (
            <>
              <HeatmapPager
                range={activityRange}
                page={activityPage}
                pages={HEATMAP_PAGES}
                busy={ankiPageBusy}
                onPage={(page) => {
                  setActivityPage(page);
                  setSelectedDayAgo(null);
                }}
              >
                <View style={styles.activityPlots}>
                  {ankiPlotted && (
                    <ActivityTotal name="Anki" unit="cards" grid={ankiGrid} color={sources.anki.text} swatch={sources.anki.tone(SOURCE_TONE).front} />
                  )}
                  {ankiPlotted && wkPlotted && (
                    <View style={[styles.activityDivider, {backgroundColor: colors.outlineVariant}]} />
                  )}
                  {wkPlotted && (
                    <ActivityTotal
                      name="WaniKani"
                      unit="subjects"
                      grid={wkGrid}
                      color={sources.wanikani.text}
                      swatch={sources.wanikani.tone(SOURCE_TONE).front}
                    />
                  )}
                </View>
                {(ankiPlotted && ankiGrid) || (wkPlotted && wkGrid) ? (
                  <IsometricHeatmap
                    anki={ankiPlotted ? ankiGrid : null}
                    wk={wkPlotted ? wkGrid : null}
                    selectedDayAgo={selectedDayAgo}
                    onSelectDay={setSelectedDayAgo}
                    entrance={activityEntrance}
                    page={activityPage}
                  />
                ) : (
                  <View style={styles.activitySlotLoading}>
                    <BusySpinner size={18} />
                    <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>{DOWNSTREAM_LOADING}</Text>
                  </View>
                )}
              </HeatmapPager>

              {((ankiPlotted && ankiGrid?.partial) || (wkPlotted && wkGrid?.partial)) && (
                <Note>
                  {[
                    ankiPlotted && ankiGrid?.partial
                      ? wkPlotted
                        ? "Some Anki days unknown."
                        : "Some days unknown."
                      : null,
                    wkPlotted && wkGrid?.partial ? "Older days may be incomplete." : null,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </Note>
              )}
            </>
          )}
        </AnalyticsSection>

        {/* Accuracy — cumulative over every answer WaniKani still counts for this account, which is
            why it carries no date range: the API keeps a running total per subject, not a log. While
            WaniKani has no numbers the section draws the design's motif and one line, no second action. */}
        <AnalyticsSection title="Accuracy" meta="WaniKani">
          {wkData == null ? (
            <AnalyticsEmpty
              art={AccuracyArt}
              message={downstreamMessage(wkState, "Answer accuracy will appear here.")}
              minHeight={wkState.state === "loading" ? heights.accuracy : undefined}
            />
          ) : overall == null ? (
            <InlineUnavailable>Accuracy unavailable.</InlineUnavailable>
          ) : (
            <View style={styles.accuracy}>
              <View accessible style={styles.figure}>
                <AnimatedValueText
                  value={overall.label}
                  count={overall.share == null ? null : {value: overall.share * 100, decimals: 0, suffix: "%"}}
                  entrance={wkEntrance}
                  style={[typeScale.homeCount, {color: colors.accent}]}
                />
                <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>of your answers are right</Text>
              </View>
              <AnswerBar right={overall.correct} wrong={overall.wrong} entrance={wkEntrance} />
              <FigureColumns
                columns={[
                  {
                    title: "By question",
                    figures: [
                      {key: "meaning", label: "Meaning", text: meaning.label},
                      {key: "reading", label: "Reading", text: reading.label},
                    ],
                  },
                  {
                    title: "By subject",
                    figures: subjects.map((subject) => ({key: subject.key, label: subject.name, text: subject.label})),
                  },
                ].filter((column) => column.figures.length > 0)}
              />
            </View>
          )}
        </AnalyticsSection>

        {/* Level progress — how long a level is taking, from WaniKani's own level progressions. A
            level's duration is its start to its pass, not its completion time, which is when the last
            item on it was finished rather than when the level was left behind. While WaniKani has no
            numbers the section draws the design's motif and one line, and no second action. */}
        <AnalyticsSection title="Level progress" meta="WaniKani">
          {wkData == null ? (
            <AnalyticsEmpty
              art={LevelProgressArt}
              message={downstreamMessage(wkState, "Your level history will appear here.")}
              minHeight={wkState.state === "loading" ? heights.ridge : undefined}
            />
          ) : history == null ? (
            <InlineUnavailable>Level history unavailable.</InlineUnavailable>
          ) : history.length === 0 ? (
            <InlineUnavailable>WaniKani has no level history for this account.</InlineUnavailable>
          ) : (
            <>
              <View style={styles.metrics}>
                <MetricPair
                  left={{
                    value: levelDays == null ? "—" : levelDays < 1 ? "<1" : String(Math.floor(levelDays)),
                    count: levelDays == null || levelDays < 1 ? null : {value: Math.floor(levelDays), decimals: 0},
                    caption: `${levelDays != null && levelDays < 2 ? "day" : "days"} on level ${level}`,
                    muted: levelDays == null,
                    hero: false,
                  }}
                  right={{
                    value: medianDays == null ? "—" : medianDays.toFixed(1),
                    count: {value: medianDays, decimals: 1},
                    caption: "days, median level",
                    muted: medianDays == null,
                    hero: false,
                  }}
                  entrance={wkEntrance}
                />
              </View>
              {levelRows.length > 0 ? (
                <RidgeChart
                  points={levelRows.map((row) => ({
                    key: String(row.level),
                    label: row.current ? "So far" : `Level ${row.level}`,
                    value: row.days,
                    text: `${row.days.toFixed(1)}d`,
                    spoken: `Level ${row.level}: ${row.days.toFixed(1)} days${row.current ? ", so far" : ""}`,
                  }))}
                  entrance={wkEntrance}
                />
              ) : (
                <Note>No finished levels yet.</Note>
              )}
            </>
          )}
        </AnalyticsSection>

        {stale.length > 0 && (
          <Text style={[typeScale.bodySmall, styles.stale, {color: colors.onSurfaceVariant}]}>
            {stale.join(" ")}
          </Text>
        )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  content: {...CONTENT_COLUMN, paddingHorizontal: spacing.contentInset},
  // The dismiss target is exactly the content's own box: it adds no height or width of its own, so a
  // tap in the page's empty space still reaches it while every child control keeps its own touch.
  contentDismiss: {width: "100%"},
  // Home's header starts at 12 dp of column padding + 11 dp above the wordmark; Settings uses 23 too.
  header: {marginTop: 23},
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.l,
  },
  headerHeading: {flex: 1},
  /**
   * The one control on the page: the 48 dp target Home's header mark uses, with no fill of its own —
   * the accent lives on the glyph, so the header stays whitespace and type.
   */
  refresh: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  note: {
    ...typeScale.bodySmall,
    marginTop: 12,
  },
  stale: {marginTop: spacing.xl},
  metrics: {marginBottom: spacing.s},
  activityPlots: {flexDirection: "row", gap: spacing.l, marginTop: spacing.s, marginBottom: spacing.xl},
  activityTotal: {flex: 1, minWidth: 0, gap: spacing.xs},
  activityDivider: {width: 1},
  activityName: {flexDirection: "row", alignItems: "center", gap: spacing.s},
  activitySwatch: {width: 10, height: 10, borderRadius: 3},
  figure: {flexDirection: "row", alignItems: "center", gap: 7},
  accuracy: {gap: spacing.l},
  serviceSection: {gap: spacing.l},
  serviceHeader: {flexDirection: "row", alignItems: "center", gap: spacing.m},
  serviceTitles: {flex: 1, minWidth: 0},
  serviceStatus: {marginTop: spacing.xs, flexDirection: "row", alignItems: "center", gap: spacing.xs},
  activitySlotLoading: {
    width: "100%",
    aspectRatio: ISOMETRIC_HEATMAP_ASPECT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.s,
  },
});
