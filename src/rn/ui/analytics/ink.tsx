/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The borderless building blocks of the Analytics dashboard: the section, the hairline, the numbers,
 * the twelve-week pager, and the bars the screen composes from.
 *
 * The approved direction is Ink without cards. Nothing in this file draws a surface — there is no
 * corner radius on a container, no background behind content, no shadow and no enclosing outline.
 * A number is set apart from its neighbour by whitespace and a single 1 dp hairline, and hierarchy
 * is carried by type size alone: the eyebrow is a whisper, the figure is the loudest type on the
 * page. The only filled shapes permitted are the ones whose fill *is* a value — a heatmap cell, a
 * a progress fill, a stacked segment — and what surrounds each one is a hairline-coloured
 * track, a hairline-coloured outline, or nothing at all, so the empty remainder stays visible without
 * a surface being drawn behind it.
 *
 * The geometry follows the approved package (docs/DESIGN_SPEC.md, "borderless editorial"): sections
 * are 22 dp of top padding beneath a hairline with 24 dp above them, the first section starts 10 dp
 * under the view switcher with no rule of its own, metrics are 34 sp with -1.5 tracking, a metric
 * pair is split by one vertical hairline and nothing else, the bar rows are a 5 dp track. Colours come from `useTheme` — never a hardcoded hex, never a fixed
 * violet — so the reader's accent repaints every fill and the hairlines follow the light and dark
 * schemes.
 */
import React, {useEffect, useRef, useState} from "react";
import {
  InteractionManager,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
} from "react-native";
import Svg, {Path} from "react-native-svg";
import {useIsFocused} from "@react-navigation/native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import {PressableScale} from "../PressableScale";
import {useTheme} from "../theme";
import {PRESS_EASING_REANIMATED, spacing, typeScale} from "../tokens";
import {InkIcon} from "../InkIcon";
import {BusySpinner} from "../review/review-ui";
import type {Artwork} from "./illustrations";

/** How a source that cannot be read is marked: neutral, a wait, or a failure. */
export type SourceTone = "neutral" | "warning" | "error";

/**
 * Where the source motif gives way to a smaller one, in dp. Below it the page's own content inset
 * shrinks to 16 dp as well, so the artwork steps down with the text rather than crowding it.
 */
const NARROW_WIDTH = 360;

/**
 * The key of a distribution segment, in dp: a small square before the category's name, drawn in the
 * segment's own tone and opacity so the bar and the key under it cannot be read two ways.
 */
const DISTRIBUTION_SWATCH_SIZE = 8;

/**
 * The usable touch height of a distribution category in the bar, in dp: a real 48 dp target with the
 * 9 dp capsule centred inside it. The bar is too thin to hit reliably, and an Android touch target
 * cannot reach outside the bounds of the view that owns it, so the wrapper itself is this tall and
 * the hit layer is a normal child filling it — not a negative inset hanging out of the parent. The
 * segments' widths, and so the drawn proportions, are untouched; only the empty space above and
 * below the capsule is new.
 */
const DISTRIBUTION_TOUCH_HEIGHT = 48;

/**
 * How strongly the categories other than the selected one are faded while a selection is active. The
 * selected segment is painted at full accent instead, so the reader's choice is the strongest mark in
 * the bar and the rest recede; the segments' widths — the counts they carry — are untouched.
 */
const DISTRIBUTION_DIM_OPACITY = 0.35;

/** The height of the whole stacked bar, in dp: the pill both layers and the outer clip share. */
const DISTRIBUTION_BAR_HEIGHT = 9;

/**
 * Every painted stage layer is a full pill at its own cumulative width, so both ends of every layer
 * are round; the layers above cover the left caps of the layers below, and the outer pill clips the
 * one right cap that should show.
 */
const DISTRIBUTION_LAYER_RADIUS = DISTRIBUTION_BAR_HEIGHT / 2;

/**
 * The analytics entrance: one deliberately slow, decelerating sweep shared by every figure and fill
 * on a screen that has just come into view with data ready. The cubic Bézier spends most of its
 * distance early and then settles for the rest of the duration; reduced motion sets the same value
 * straight to its final state.
 */
const ANALYTICS_ENTRANCE_MS = 1100;
const ANALYTICS_ENTRANCE_EASING = Easing.bezier(0.23, 1, 0.32, 1);

/** The count-up text is a normal Text, driven by one shared ticker at ~20 Hz to avoid render churn. */
const COUNT_UPDATE_MS = 50;

const countTickers = new Set<() => boolean>();
let countFrame = 0;
let countLast = 0;

function runCountTick(now: number) {
  countFrame = 0;
  if (now - countLast >= COUNT_UPDATE_MS) {
    countLast = now;
    for (const step of Array.from(countTickers)) {
      if (!step()) {
        countTickers.delete(step);
      }
    }
  }
  if (countTickers.size > 0) {
    countFrame = requestAnimationFrame(runCountTick);
  }
}

function subscribeCountTick(step: () => boolean): () => void {
  countTickers.add(step);
  if (countFrame === 0) {
    countFrame = requestAnimationFrame(runCountTick);
  }
  return () => {
    countTickers.delete(step);
    if (countTickers.size === 0 && countFrame !== 0) {
      cancelAnimationFrame(countFrame);
      countFrame = 0;
    }
  };
}

/** How long a selected/dimmed state takes to settle, in ms: short enough to feel immediate. */
const DISTRIBUTION_SELECT_MS = 160;

/**
 * One entrance shared value per data source. The animation starts once, when the screen is focused
 * and that source has answered; a refresh, a legend tap, the freshness clock or a text-size change
 * never restarts it. A component that mounts after the sweep is already at 1 renders its final state.
 */
export function useAnalyticsEntrance(ready: boolean): SharedValue<number> {
  const reducedMotion = useReducedMotion();
  const entrance = useSharedValue(reducedMotion ? 1 : 0);
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) {
      return;
    }
    started.current = true;
    if (reducedMotion) {
      entrance.value = 1;
      return;
    }
    // The tab transition and the first layout of the screen are the expensive frames; the sweep
    // starts after those interactions finish, so it is not competing with them for the UI thread.
    let ran = false;
    const task = InteractionManager.runAfterInteractions(() => {
      ran = true;
      entrance.value = withTiming(1, {
        duration: ANALYTICS_ENTRANCE_MS,
        easing: ANALYTICS_ENTRANCE_EASING,
      });
    });
    return () => {
      task.cancel();
      // A cancelled-before-running task must not burn the one shot: a later ready transition is
      // allowed to schedule again. Once it has run, the sweep is not replayed.
      if (!ran) {
        started.current = false;
      }
    };
  }, [ready, reducedMotion, entrance]);
  return entrance;
}

/**
 * A colour that is already composited onto the page's own background, so a bar layer or a legend
 * swatch is fully opaque and no two layers can bleed through one another. Only the `#RGB` and
 * `#RRGGBB` forms the theme bridge resolves are composited; any other string is returned unchanged
 * rather than guessed at.
 */
function opaqueOnBackground(foreground: string, background: string, alpha: number): string {
  const fg = parseHex(foreground);
  const bg = parseHex(background);
  if (fg == null || bg == null || alpha >= 1) {
    return foreground;
  }
  const a = Math.min(1, Math.max(0, alpha));
  const mix = (front: number, back: number) => Math.round(front * a + back * (1 - a));
  return `rgb(${mix(fg.r, bg.r)}, ${mix(fg.g, bg.g)}, ${mix(fg.b, bg.b)})`;
}

/** The RGB of a `#RGB` or `#RRGGBB` string, or null for anything the bridge did not promise. */
function parseHex(color: string): {r: number; g: number; b: number} | null {
  const hex = color.trim();
  if (!hex.startsWith("#")) {
    return null;
  }
  const value = hex.slice(1);
  if (value.length === 3) {
    return {
      r: Number.parseInt(`${value[0]}${value[0]}`, 16),
      g: Number.parseInt(`${value[1]}${value[1]}`, 16),
      b: Number.parseInt(`${value[2]}${value[2]}`, 16),
    };
  }
  if (value.length === 6) {
    return {
      r: Number.parseInt(value.slice(0, 2), 16),
      g: Number.parseInt(value.slice(2, 4), 16),
      b: Number.parseInt(value.slice(4, 6), 16),
    };
  }
  return null;
}

/**
 * The count-up formatter, kept worklet-safe: no locale database, no display-string parsing, just the
 * same comma grouping `formatCount` draws and the same fixed decimal the screen states. The fallback
 * for a null figure is the exact string the screen already formatted, so unknown and empty values
 * never count up from zero.
 */
function countText(value: number, decimals: number, suffix: string): string {
  "worklet";
  const safe = Number.isFinite(value) ? value : 0;
  if (decimals > 0) {
    return `${safe.toFixed(decimals)}${suffix}`;
  }
  const rounded = Math.round(safe);
  const sign = rounded < 0 ? "-" : "";
  const digits = String(Math.abs(rounded));
  let grouped = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) {
      grouped += ",";
    }
    grouped += digits[index];
  }
  return `${sign}${grouped}${suffix}`;
}

/**
 * A figure that sweeps from zero to its real value on the shared entrance. It is a normal Text: the
 * shared entrance still runs on the UI thread, and this component samples it at a bounded rate so a
 * page of figures does not mount a native TextInput per number. The final string is the exact value
 * the surrounding label already announces to a screen reader.
 */
export function initialAnimatedDisplay(
  value: string,
  count: {value: number | null; decimals?: number; suffix?: string} | null | undefined,
  entranceValue: number,
  reducedMotion: boolean
): string {
  if (count?.value == null || reducedMotion || entranceValue >= 1) {
    return value;
  }
  return countText(0, count.decimals ?? 0, count.suffix ?? "");
}

export function AnimatedValueText({
  value,
  count,
  entrance,
  style,
}: {
  /** The finished string, the fallback when there is nothing to count up. */
  value: string;
  /** The raw figure and its formatting, or null for a dash or a word that must not count. */
  count?: {value: number | null; decimals?: number; suffix?: string} | null;
  entrance: SharedValue<number>;
  style: StyleProp<TextStyle>;
}): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const focused = useIsFocused();
  const decimals = count?.decimals ?? 0;
  const suffix = count?.suffix ?? "";
  const raw = count?.value ?? null;
  // A normal Text is far cheaper to mount than a native TextInput. The count is sampled from the
  // UI-thread entrance at a bounded rate, and only a changed string is sent through React; the ring
  // and bar still move entirely on the UI thread.
  const [display, setDisplay] = useState(() =>
    initialAnimatedDisplay(value, count, entrance.value, reducedMotion)
  );
  const displayRef = useRef(display);

  useEffect(() => {
    if (raw == null) {
      return;
    }
    if (reducedMotion || entrance.value >= 1 || raw === 0) {
      if (displayRef.current !== value) {
        displayRef.current = value;
        setDisplay(value);
      }
      return;
    }
    if (!focused) {
      return;
    }
    return subscribeCountTick(() => {
      const progress = entrance.value;
      const next = progress >= 1 ? value : countText(raw * progress, decimals, suffix);
      if (next !== displayRef.current) {
        displayRef.current = next;
        setDisplay(next);
      }
      return progress < 1;
    });
  }, [raw, decimals, suffix, entrance, reducedMotion, value, focused]);

  if (raw == null) {
    return <Text style={style}>{value}</Text>;
  }
  return <Text style={style}>{display}</Text>;
}

/**
 * One titled group of numbers. The hairline over the group and the whitespace around it are what
 * separate it from its neighbour — the card that used to do that job is gone, so the rule and the
 * rhythm have to carry the grouping alone.
 *
 * `first` lifts the rule and the top padding for the section that opens the page: the view switcher's
 * own 1 dp underline already sits directly above it, and a second line there would read as a doubled
 * edge. The first section starts 10 dp under that switcher; every later one is 24 dp below the
 * content before it and begins its own rule 22 dp above its content.
 */
export function AnalyticsSection({
  title,
  meta,
  action,
  first = false,
  children,
}: {
  title: string;
  meta?: string | null;
  /** A control in the meta's place. */
  action?: React.ReactNode;
  first?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View
      style={[
        styles.section,
        first
          ? {marginTop: spacing.xl}
          : {
              borderTopWidth: 1,
              borderTopColor: colors.outlineVariant,
              paddingTop: spacing.contentInset,
              marginTop: spacing.xl,
            },
      ]}
    >
      <View style={[styles.sectionHeader, action != null && styles.sectionHeaderAction]}>
        <Text
          accessibilityRole="header"
          style={[typeScale.titleMedium, styles.sectionTitle, {color: colors.onSurface}]}
        >
          {title}
        </Text>
        {action}
        {meta != null && meta !== "" ? (
          // The scope note is capped at 60% of the header so a long deck path cannot crowd the title
          // off the line; two lines are allowed rather than truncating a deck that needs both.
          <Text
            numberOfLines={2}
            style={[typeScale.labelSmall, styles.sectionMeta, {color: colors.onSurfaceVariant}]}
          >
            {meta}
          </Text>
        ) : null}
      </View>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

/**
 * A full-width 1 dp hairline with 17 dp of air on each side. It is the divider for everything that is
 * not a range of content — the seam between the freshness line and the figures, or between a chart
 * and the note that explains it — where a whole section would be too much structure.
 */
export function ThinRule(): React.JSX.Element {
  const {colors} = useTheme();
  return <View style={[styles.thinRule, {backgroundColor: colors.outlineVariant}]} />;
}

/** One number the dashboard states: an optional eyebrow, the figure, and what it counts. */
export interface MetricBlock {
  /** The source or scope the figure belongs to, set as an uppercase label above it. */
  eyebrow?: string | null;
  /** The figure itself, already formatted by the screen. */
  value: string;
  /**
   * The raw figure behind [value], when the figure is a count that should sweep in from zero. The
   * screen keeps formatting; a null value means the entry shows [value] as-is, with no count-up.
   */
  count?: {value: number | null; decimals?: number; suffix?: string} | null;
  /** What the figure counts, directly under it. */
  caption: string;
  /**
   * A small square drawn before [caption], in the tone of the bar segment this figure names. A bar
   * that breaks one day into the figures above it needs the key to sit on those figures, not in a
   * second row of numbers. Decorative: the caption and figure already carry the meaning.
   */
  swatch?: {color: string; opacity?: number} | null;
  /** A second line of context, a step below the caption. */
  note?: string | null;
  /** Draw the figure in the quiet ink: a number that is real but not the point of the section. */
  muted?: boolean;
  /** Use the display size. Off drops to the metric scale for a figure that must not shout. */
  hero?: boolean;
}

/**
 * A single metric: the eyebrow, the figure and its caption, nothing enclosing them.
 *
 * Type size is the whole hierarchy here — the figure is 34 sp with -1.5 tracking so it reads as a
 * display number, and everything around it is body-small. The block is one accessibility node, so a
 * screen reader hears "Anki, 31 cards waiting, 5 new · 3 learning · 23 review" as a single statement
 * instead of four loose fragments.
 */
export function Metric({
  eyebrow,
  value,
  count,
  caption,
  swatch = null,
  note,
  muted = false,
  hero = true,
  entrance,
}: MetricBlock & {entrance: SharedValue<number>}): React.JSX.Element {
  const {colors} = useTheme();
  const figureColor = muted ? colors.onSurfaceVariant : hero ? colors.onSurface : colors.accent;
  // The eyebrow is named first, then the figure with its caption, then the note — the order the eye
  // reads them, so the spoken label and the drawn block agree.
  const label = [eyebrow, `${value} ${caption}`, note]
    .filter((part): part is string => part != null && part !== "")
    .join(", ");
  return (
    <View accessible accessibilityLabel={label} style={styles.metric}>
      {eyebrow != null && eyebrow !== "" ? (
        <Text style={[styles.metricEyebrow, {color: colors.onSurfaceVariant}]}>{eyebrow}</Text>
      ) : null}
      <AnimatedValueText
        value={value}
        count={count}
        entrance={entrance}
        style={[hero ? styles.metricHero : typeScale.metric, {color: figureColor}]}
      />
      {swatch == null ? (
        // Exactly the original caption when there is no segment key: one Text, its own 5 dp step.
        <Text style={[typeScale.bodySmall, styles.metricCaption, {color: colors.onSurfaceVariant}]}>
          {caption}
        </Text>
      ) : (
        <View style={styles.metricCaptionRow}>
          <View
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.metricSwatch,
              {backgroundColor: swatch.color, opacity: swatch.opacity ?? 1},
            ]}
          />
          <Text style={[typeScale.bodySmall, styles.metricCaptionText, {color: colors.onSurfaceVariant}]}>
            {caption}
          </Text>
        </View>
      )}
      {note != null && note !== "" ? (
        <Text style={[typeScale.bodySmall, styles.metricNote, {color: colors.onSurfaceVariant}]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Two metrics side by side, split by exactly one vertical hairline. There is no outer border and no
 * background: the single line between the figures is the whole boundary, and 18 dp of inset on the
 * right figure keeps its text off that line while 12 dp on the left keeps it off the page edge.
 */
export function MetricPair({
  left,
  right,
  entrance,
}: {
  left: MetricBlock;
  right: MetricBlock;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View style={styles.metricPair}>
      <View style={[styles.metricPairSide, styles.metricPairLeft]}>
        <Metric {...left} entrance={entrance} />
      </View>
      <View
        style={[
          styles.metricPairSide,
          styles.metricPairRight,
          {borderLeftWidth: 1, borderLeftColor: colors.outlineVariant},
        ]}
      >
        <Metric {...right} entrance={entrance} />
      </View>
    </View>
  );
}

/**
 * A plain label-and-value line, sized like a list row rather than a card. It draws its own 1 dp
 * bottom hairline on every row, including the last one: the alternative — a `last` prop threaded
 * through every caller — would put a layout decision in the screen's hands for no gain, and a
 * trailing rule under the final row of a section is the quieter cost. The screen composes these so
 * that a trailing rule is acceptable where it lands.
 */
export function MetricRow({label, value}: {label: string; value: string}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View style={[styles.metricRow, {borderBottomColor: colors.outlineVariant}]}>
      <Text style={[typeScale.bodySmall, styles.metricRowLabel, {color: colors.onSurfaceVariant}]}>
        {label}
      </Text>
      <Text style={[typeScale.bodyMedium, styles.metricRowValue, {color: colors.onSurface}]}>
        {value}
      </Text>
    </View>
  );
}

/**
 * The heatmap's left and right buttons with the dates on show between them. Left is twelve weeks
 * older, right twelve weeks newer, and the grid slides in from the side it was turned to. Buttons and
 * not a drag, because a sideways drag already moves between the tabs.
 */
export function HeatmapPager({
  range,
  page,
  pages,
  busy,
  onPage,
  children,
}: {
  range: string;
  /** Pages back from today; 0 is the current twelve weeks. */
  page: number;
  pages: number;
  /** The page on show is still being read. */
  busy: boolean;
  onPage: (page: number) => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const {colors} = useTheme();
  const button = (step: 1 | -1) => {
    const older = step === 1;
    const disabled = older ? page >= pages - 1 : page === 0;
    return (
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={older ? "Older weeks" : "Newer weeks"}
        accessibilityState={{disabled}}
        disabled={disabled}
        onPress={() => onPage(page + step)}
        style={[styles.heatmapTurn, older ? styles.heatmapTurnOlder : styles.heatmapTurnNewer]}
      >
        <View style={older && styles.heatmapTurnFlipped}>
          <InkIcon name="chevron" size={18} color={disabled ? colors.outlineVariant : colors.accent} />
        </View>
      </PressableScale>
    );
  };

  return (
    <View>
      <View style={styles.heatmapPager}>
        {button(1)}
        <View style={styles.heatmapRange}>
          <Text style={[typeScale.labelMedium, styles.heatmapRangeText, {color: colors.onSurfaceVariant}]}>
            {range}
          </Text>
          {busy && <BusySpinner size={14} />}
        </View>
        {button(-1)}
      </View>
      {children}
    </View>
  );
}

/**
 * One part of a distribution: the segment a bar sizes by its count, and the row the legend states
 * under it. The two are the same object on purpose — the bar reads its count and its tone, the legend
 * reads its figure and its name — so the key under a bar can never drift from the segment it explains.
 */
export interface DistributionPart {
  key: string;
  /** The name the legend sets under its figure ("Guru"). */
  label: string;
  /** The longer name the bar's spoken summary uses when the legend's own is an abbreviation. */
  spoken?: string;
  /** The count the bar sizes the segment by. */
  count: number;
  /** That count as the legend states it, formatted by the screen. */
  value: string;
  /** The tone of the segment: the reader's accent, never a hue of the page's own. */
  color: string;
  /** The strength of that accent, which the swatch repeats exactly. */
  opacity?: number;
}

/**
 * The counts under a distribution bar: each item is its figure over its key, and the row wraps when
 * the type is scaled up rather than letting one column crush another. The row spreads across the
 * width the bar above it spans, so a key sits under the segment it names instead of in a list of its
 * own; when the items wrap, the last line keeps the same spread and reads as a continuation.
 *
 * Every key leads with a small square in its segment's own tone, strength and backing — a category the
 * bar drew, and one it dropped for a zero count, alike — so a key never has to be matched to a bar by
 * position.
 *
 * A count is a figure and not prose: it is set at the value size in the strongest ink, with its name
 * beneath it at the section-meta size in the quiet ink — the same two-step the metrics use, at one
 * scale down. Each item is one accessibility node reading "312 New", so a screen reader never has to
 * pair a floating number with the word under it.
 *
 * Every item is a selectable button: it reports whether it is the chosen category, so a screen
 * reader can pick a segment too thin for a finger to hit in the bar, and the bar's own summary is
 * left standing beside it. The button keeps a full 48 dp of height whatever its type size, so a key
 * is as easy to hit as the bar it names.
 */
export function CountLegend({
  items,
  selectedKey,
  onSelect,
  entrance,
}: {
  items: DistributionPart[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  return (
    <View style={styles.countLegend}>
      {items.map((item) => (
        <CountLegendButton
          key={item.key}
          item={item}
          selectedKey={selectedKey}
          onSelect={onSelect}
          entrance={entrance}
        />
      ))}
    </View>
  );
}

/**
 * One key under the bar: its figure, its swatch and its name, with the choice carried by animated
 * emphasis rather than by a hard style swap. The swatch keeps the fill the bar just painted on the
 * track-tone backing; a chosen key rings it in the accent and lifts its name to the strongest ink.
 */
function CountLegendButton({
  item,
  selectedKey,
  onSelect,
  entrance,
}: {
  item: DistributionPart;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  const reducedMotion = useReducedMotion();
  const selected = item.key === selectedKey;
  const alpha = item.opacity ?? 1;
  const normalColor = opaqueOnBackground(item.color, colors.background, alpha);
  const dimColor = opaqueOnBackground(
    item.color,
    colors.background,
    alpha * DISTRIBUTION_DIM_OPACITY
  );
  // 0 is the untouched stage, 1 is dimmed by another choice, 2 is the chosen stage at full accent.
  const target = selectedKey == null ? 0 : selected ? 2 : 1;
  const swatch = useSharedValue(target);
  const emphasis = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    swatch.value = reducedMotion
      ? target
      : withTiming(target, {duration: DISTRIBUTION_SELECT_MS, easing: PRESS_EASING_REANIMATED});
  }, [target, reducedMotion, swatch]);
  useEffect(() => {
    const next = selected ? 1 : 0;
    emphasis.value = reducedMotion
      ? next
      : withTiming(next, {duration: DISTRIBUTION_SELECT_MS, easing: PRESS_EASING_REANIMATED});
  }, [selected, reducedMotion, emphasis]);

  const swatchStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      swatch.value,
      [0, 1, 2],
      [normalColor, dimColor, item.color]
    ),
  }));
  const ringStyle = useAnimatedStyle(() => ({opacity: emphasis.value}));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      emphasis.value,
      [0, 1],
      [colors.onSurfaceVariant, colors.onSurface]
    ),
  }));

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{selected}}
      accessibilityLabel={`${item.value} ${item.label}`}
      onPress={() => onSelect(item.key)}
      style={styles.countLegendItem}
    >
      <AnimatedValueText
        value={item.value}
        count={{value: item.count, decimals: 0}}
        entrance={entrance}
        style={[typeScale.titleMedium, {color: colors.onSurface}]}
      />
      <View style={styles.countLegendKey}>
        {/* The swatch is the same opaque composite the bar paints for this stage, so a dimmed bar
            and its key always show one shade; the chosen key adds an accent ring outside the swatch
            without changing the 8 dp key's size. */}
        <View style={styles.countLegendSwatchWrap}>
          <Animated.View style={[styles.countLegendSwatch, swatchStyle]} />
          <Animated.View
            pointerEvents="none"
            style={[styles.countLegendSwatchRing, {borderColor: colors.accent}, ringStyle]}
          />
        </View>
        <Animated.Text
          numberOfLines={2}
          style={[typeScale.labelSmall, styles.countLegendLabel, labelStyle]}
        >
          {item.label}
        </Animated.Text>
      </View>
    </PressableScale>
  );
}

/**
 * One proportional bar for parts of a whole: every stage is painted as its own fully rounded pill at
 * its cumulative width, and the layers are drawn darkest/last-stage first so each lighter stage lies
 * over the beginning of the next. That leaves no gap, notch or border between stages — each lighter
 * cap simply overlaps the darker one below — while the outer pill clips the one right cap that should
 * show. The bar carries the whole statement for a screen reader, and the key belongs to the caller,
 * which hands the same parts to [CountLegend] so the bar and its key are one array read twice.
 *
 * The bar is also a way to choose: the wrapper is a real 48 dp touch row with the capsule centred
 * inside it, and the hit layer below still divides that row by each stage's own count — the
 * cumulative paint layers never replace the non-cumulative hit regions. A zero-count category has no
 * segment to press, so it is chosen from its legend like any other. A caller with no legend — one
 * static readout with its key already on the figures above it — omits `onSelect`, and the hit layer
 * is not drawn at all; `accessibilityLabel` then states the bar's own reading instead of a summary
 * built from counts.
 */
export function StackedBar({
  segments,
  selectedKey,
  onSelect,
  accessibilityLabel,
  entrance,
}: {
  segments: DistributionPart[];
  selectedKey: string | null;
  /** Absent when the bar is a static readout: no hit layer is drawn and nothing can be chosen. */
  onSelect?: (key: string) => void;
  /** Overrides the count-based summary for a caller that states its own shares. */
  accessibilityLabel?: string;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  const drawn = segments.filter((segment) => segment.count > 0);
  const total = drawn.reduce((sum, segment) => sum + segment.count, 0);
  const layers: {segment: DistributionPart; cumulative: number}[] = [];
  let running = 0;
  for (const segment of drawn) {
    running += segment.count;
    layers.push({segment, cumulative: total > 0 ? running / total : 0});
  }
  const barWidth = useSharedValue(0);
  // GPU-only scaleX reveal so entrance never triggers Yoga layout passes per frame.
  const revealStyle = useAnimatedStyle(() => {
    const s = entrance.value;
    return {
      transform: [{translateX: -barWidth.value * (1 - s) * 0.5}, {scaleX: s}],
    };
  });
  const summary =
    accessibilityLabel ??
    segments.map((segment) => `${segment.spoken ?? segment.label} ${segment.count}`).join(", ");
  // A static bar has no selection: the hit layer and its handlers exist only when a caller asks.
  const select = onSelect;
  return (
    <View style={styles.stackedBarWrap}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        onLayout={(event) => {
          barWidth.value = event.nativeEvent.layout.width;
        }}
        style={[styles.stackedBar, {backgroundColor: colors.outlineVariant}]}
      >
        <Animated.View pointerEvents="none" style={[styles.stackedBarReveal, revealStyle]}>
          {/* Reverse stage order: the full/darkest layer is laid down first, then each lighter
              stage over it, so the visible region for a stage is its own layer and its rounded
              right cap overlaps the next darker stage's beginning. */}
          {layers
            .slice()
            .reverse()
            .map(({segment, cumulative}) => (
              <StackedPaintLayer
                key={segment.key}
                segment={segment}
                cumulative={cumulative}
                selectedKey={selectedKey}
              />
            ))}
        </Animated.View>
      </View>
      {/* The bar's touch layer, a normal child of the 48 dp wrapper: the same non-cumulative
          proportional columns as the counts, independent of the cumulative paint layers above. It
          carries no ink and no accessibility of its own — the visible key is the spoken control, and
          this is only the sighted reader's quicker way to it. */}
      {select != null && (
        <View style={styles.stackedHitLayer} pointerEvents="box-none">
          {drawn.map((segment) => (
            <PressableScale
              key={segment.key}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              onPress={() => select(segment.key)}
              style={{flexGrow: segment.count, height: "100%"}}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * One cumulative paint layer. Its width is the running share of the drawn total, so the rounded right
 * cap always sits where that stage ends; its colour is an opaque composite of the stage's accent
 * strength on the page background, so no layer opacity can bleed through the next. Selection moves
 * the colour between the untouched, dimmed and full-accent composites on the existing interaction
 * timing.
 */
function StackedPaintLayer({
  segment,
  cumulative,
  selectedKey,
}: {
  segment: DistributionPart;
  cumulative: number;
  selectedKey: string | null;
}): React.JSX.Element {
  const {colors} = useTheme();
  const reducedMotion = useReducedMotion();
  const alpha = segment.opacity ?? 1;
  const normalColor = opaqueOnBackground(segment.color, colors.background, alpha);
  const dimColor = opaqueOnBackground(
    segment.color,
    colors.background,
    alpha * DISTRIBUTION_DIM_OPACITY
  );
  // 0 is the untouched stage, 1 is dimmed by another choice, 2 is the chosen stage at full accent.
  const target = selectedKey == null ? 0 : segment.key === selectedKey ? 2 : 1;
  const emphasis = useSharedValue(target);
  useEffect(() => {
    emphasis.value = reducedMotion
      ? target
      : withTiming(target, {duration: DISTRIBUTION_SELECT_MS, easing: PRESS_EASING_REANIMATED});
  }, [target, reducedMotion, emphasis]);
  const layerStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      emphasis.value,
      [0, 1, 2],
      [normalColor, dimColor, segment.color]
    ),
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.stackedPaintLayer, {width: `${cumulative * 100}%`}, layerStyle]}
    />
  );
}

/**
 * What a source's own section shows when it cannot be read at all: the design's motif, the state's own
 * dot or spinner, the message, and the one action that fixes it. It is drawn once per source — the
 * sections that read the same source draw a line of their own instead — and it is still not a card:
 * the motif sits on the page with no panel, fill or radius around it.
 */
export function SourceUnavailable({
  art: Art,
  tone = "neutral",
  busy = false,
  title,
  detail,
  action,
  minHeight,
}: {
  art: React.ComponentType<Artwork>;
  tone?: SourceTone;
  busy?: boolean;
  title: string;
  detail: string;
  action?: {label: string; onPress: () => void};
  minHeight?: number;
}): React.JSX.Element {
  const {colors} = useTheme();
  const {width} = useWindowDimensions();
  // The dot and the message agree on the tone; a neutral state keeps the page's ink and the muted dot
  // the navigation uses for "nothing is wrong here".
  const toneColor = tone === "error" ? colors.error : tone === "warning" ? colors.warning : null;
  return (
    <View style={[styles.sourceBody, minHeight != null && {minHeight}]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.sourceArt, width < NARROW_WIDTH && styles.sourceArtNarrow]}
      >
        <Art color={colors.accent} background={colors.background} />
      </View>
      <View style={styles.sourceCopy}>
        <View style={styles.sourceStatus}>
          {busy ? (
            <BusySpinner size={20} />
          ) : (
            <View style={[styles.sourceDot, {backgroundColor: toneColor ?? colors.fine}]} />
          )}
          <Text style={[styles.sourceTitle, {color: toneColor ?? colors.onSurface}]}>{title}</Text>
        </View>
        <Text style={[styles.sourceDetail, {color: colors.onSurfaceVariant}]}>{detail}</Text>
        {action != null ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={action.onPress}
            style={styles.sourceAction}
          >
            <Text style={[typeScale.labelLarge, {color: colors.accent}]}>{action.label}</Text>
            <ChevronRight color={colors.accent} />
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

/**
 * A section whose only source has nothing to give it: the design's motif and one short line, and no
 * action — the action lives in the source's own summary above, and repeating it here would offer the
 * same fix three times down the page.
 */
export function AnalyticsEmpty({
  art: Art,
  message,
  minHeight,
}: {
  art: React.ComponentType<Artwork>;
  message: string;
  minHeight?: number;
}): React.JSX.Element {
  const {colors} = useTheme();
  const {width} = useWindowDimensions();
  return (
    <View style={[styles.emptyRow, minHeight != null && {minHeight}]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.emptyArt, width < NARROW_WIDTH && styles.emptyArtNarrow]}
      >
        <Art color={colors.accent} background={colors.background} />
      </View>
      <Text style={[styles.emptyCopy, {color: colors.onSurfaceVariant}]}>{message}</Text>
    </View>
  );
}

/** The design's chevron: the trail of the one action a section offers, drawn at the label's own size. */
function ChevronRight({color}: {color: string}) {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24">
      <Path
        d="m9 6 6 6-6 6"
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * The honest "we cannot read this" block: a line of explanation fenced above and below by the same
 * hairline the sections use, and an optional text action under it. It is not a banner and not a card —
 * there is no fill and no radius — because unavailability is not a thing to look at, it is a thing to
 * read and move past. The action is a plain accent-coloured text with a full-height 48 dp target,
 * never a filled button.
 */
export function InlineUnavailable({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: {label: string; onPress: () => void};
}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View
      style={[
        styles.unavailable,
        {borderTopColor: colors.outlineVariant, borderBottomColor: colors.outlineVariant},
      ]}
    >
      <Text style={[typeScale.bodySmall, styles.unavailableText, {color: colors.onSurfaceVariant}]}>
        {children}
      </Text>
      {action != null ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={styles.unavailableAction}
        >
          <Text style={[typeScale.labelLarge, {color: colors.accent}]}>{action.label}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {width: "100%"},
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: spacing.s,
    marginBottom: 17,
  },
  sectionHeaderAction: {alignItems: "center", flexWrap: "wrap"},
  sectionTitle: {flexShrink: 1},
  sectionMeta: {maxWidth: "60%", textAlign: "right"},
  sectionBody: {gap: spacing.m},
  thinRule: {width: "100%", height: 1, marginVertical: 17},
  metric: {minWidth: 0},
  // `typeScale.eyebrow` (11 sp, tracked 1.2 px) plus the uppercase the role leaves to its caller: small
  // enough to stay quiet beside a 34 sp figure, open enough to read as a label rather than squeezed body text.
  metricEyebrow: {...typeScale.eyebrow, textTransform: "uppercase"},
  metricHero: {...typeScale.metricHero},
  // The caption keeps its original 5 dp step. Only a caption that leads with a segment swatch takes
  // the row: the 8 dp swatch never shrinks, so the caption text wraps beside it.
  metricCaption: {marginTop: 5},
  metricCaptionRow: {flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5},
  metricCaptionText: {flexShrink: 1},
  metricSwatch: {width: 8, height: 8, borderRadius: 2, flexShrink: 0},
  metricNote: {marginTop: 8},
  metricPair: {flexDirection: "row", alignItems: "flex-start"},
  metricPairSide: {flex: 1, minWidth: 0},
  metricPairLeft: {paddingRight: 12},
  metricPairRight: {paddingLeft: 18},
  metricRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.s,
    paddingVertical: 15,
    borderBottomWidth: 1,
  },
  metricRowLabel: {flexShrink: 1},
  metricRowValue: {fontWeight: "700"},
  // Twelve columns of seven rows. The gaps are the size of the hole between two cells, and the rows
  // share the grid's width because the cells flex — that is what keeps the grid inside a 320 dp
  // section without a scroll or a second layout for narrow screens.
  heatmapPager: {flexDirection: "row", alignItems: "center", marginBottom: spacing.xs},
  // The chevrons sit on the section's own edges while the button around each keeps a 44 dp target.
  heatmapTurn: {width: 44, height: 44, justifyContent: "center"},
  heatmapTurnOlder: {alignItems: "flex-start"},
  heatmapTurnNewer: {alignItems: "flex-end"},
  heatmapTurnFlipped: {transform: [{rotate: "180deg"}]},
  heatmapRange: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.s,
  },
  heatmapRangeText: {flexShrink: 1, textAlign: "center"},
  countLegend: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: spacing.m,
    rowGap: spacing.s,
  },
  countLegendItem: {minWidth: 0, flexShrink: 1, minHeight: DISTRIBUTION_TOUCH_HEIGHT},
  // The swatch sits on the label's first line rather than centred on the block, so a name that wraps
  // to a second line still has its key beside the word it starts with. The 4 dp is half of the 16 dp
  // label line less the 8 dp square, which is what puts the two on one optical line.
  countLegendKey: {flexDirection: "row", alignItems: "flex-start", gap: 5, marginTop: 2},
  countLegendSwatchWrap: {
    width: DISTRIBUTION_SWATCH_SIZE,
    height: DISTRIBUTION_SWATCH_SIZE,
    marginTop: 4,
  },
  countLegendSwatch: {
    flex: 1,
    borderRadius: 2,
  },
  // The ring sits outside the swatch, so a selected key wears the accent without changing the 8 dp
  // key's footprint. It fades in and out with the choice.
  countLegendSwatchRing: {
    position: "absolute",
    top: -3,
    left: -3,
    right: -3,
    bottom: -3,
    borderWidth: 2,
    borderRadius: 5,
  },
  // A name may wrap rather than truncate: "Apprentice 1-4" cut to "Appren…" would be a key that does
  // not name anything, and the row has already spread itself around whatever space is left.
  countLegendLabel: {flexShrink: 1},
  // The chart's own 48 dp touch row: the 9 dp capsule is centred in it and the invisible hit layer
  // fills it, so the whole row is a real Android touch target rather than an overflowed one.
  stackedBarWrap: {height: DISTRIBUTION_TOUCH_HEIGHT, justifyContent: "center"},
  stackedBar: {
    height: DISTRIBUTION_BAR_HEIGHT,
    borderRadius: DISTRIBUTION_LAYER_RADIUS,
    overflow: "hidden",
  },
  stackedBarReveal: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderRadius: DISTRIBUTION_LAYER_RADIUS,
    overflow: "hidden",
  },
  // Each cumulative stage is a full pill at its own width; the outer pill clips the one right cap
  // that should show and the layers above cover the left caps of the layers below.
  stackedPaintLayer: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: DISTRIBUTION_LAYER_RADIUS,
  },
  // The transparent layer over the capsule: the same proportional columns as the counts beneath it,
  // filling the wrapper's own height.
  stackedHitLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
  },
  // The motif holds its own box and never shrinks: the copy wraps beside it instead, which is what
  // keeps the two columns readable from 320 dp to 560 dp and at any text size.
  sourceBody: {flexDirection: "row", alignItems: "center", gap: spacing.m, minHeight: 91},
  sourceArt: {width: 96, height: 88, alignItems: "center", justifyContent: "center"},
  sourceArtNarrow: {width: 75, height: 75},
  sourceCopy: {flex: 1, minWidth: 0, alignItems: "flex-start", justifyContent: "center"},
  sourceStatus: {flexDirection: "row", alignItems: "center", gap: 7},
  sourceDot: {width: 6, height: 6, borderRadius: 3},
  // 13 sp/19 at 600: the design's status line, which no single type role carries. It shrinks so a long
  // message wraps beside the dot instead of pushing the row past the section.
  sourceTitle: {...typeScale.description, fontWeight: "600", flexShrink: 1},
  sourceDetail: {...typeScale.bodySmall, lineHeight: 18, marginTop: 4},
  sourceAction: {flexDirection: "row", alignItems: "center", gap: 4, minHeight: 48, marginTop: 2},
  emptyRow: {flexDirection: "row", alignItems: "center", gap: spacing.m, minHeight: 105},
  emptyArt: {width: 124, height: 85, alignItems: "center", justifyContent: "center"},
  emptyArtNarrow: {width: 100},
  emptyCopy: {...typeScale.description, flexShrink: 1, minWidth: 0, maxWidth: 180},
  unavailable: {borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 10},
  unavailableText: {lineHeight: 20},
  // A 48 dp target that hugs the label: the action gets a full-height touch area without becoming a
  // block the eye would read as a control surface.
  unavailableAction: {minHeight: 48, alignSelf: "flex-start", justifyContent: "center"},
});
