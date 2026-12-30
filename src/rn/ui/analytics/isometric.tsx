/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import React, {useEffect, useMemo, useRef, useState} from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import Svg, {G, Path} from "react-native-svg";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import {useTheme} from "../theme";
import {MOVE_MS, PAGE_EASING_REANIMATED, spacing, typeScale} from "../tokens";
import {activityCountCaption, formatCount, type HeatmapCell, type HeatmapGrid} from "./model";

type Rgb = readonly [number, number, number];

export interface BlockShade {
  front: string;
  top: string;
  side: string;
}

export interface IsometricPalette {
  floor: string;
  /** A block's three faces at an accent strength from 0 (the page) to 1 (the full accent). */
  tone: (strength: number) => BlockShade;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function parseRgb(color: string): Rgb {
  const hex = color.trim().replace("#", "");
  if (hex.length === 3) {
    return [
      Number.parseInt(hex[0] + hex[0], 16),
      Number.parseInt(hex[1] + hex[1], 16),
      Number.parseInt(hex[2] + hex[2], 16),
    ];
  }
  if (hex.length === 6) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  return [120, 120, 140];
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const c = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * c, a[1] + (b[1] - a[1]) * c, a[2] + (b[2] - a[2]) * c];
}

function rgbCss(c: Rgb): string {
  return `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
}

/** Block shading derived from the reader's accent and the page behind it, so every accent works. */
export function isometricPalette(accent: string, background: string, dark: boolean): IsometricPalette {
  const acc = parseRgb(accent);
  const bg = parseRgb(background);
  return {
    floor: rgbCss(mixRgb(bg, acc, dark ? 0.12 : 0.07)),
    tone(strength) {
      const front = mixRgb(bg, acc, strength);
      return {
        front: rgbCss(front),
        top: rgbCss(mixRgb(front, WHITE, dark ? 0.28 : 0.62 - 0.28 * strength)),
        side: rgbCss(dark || strength > 0.8 ? mixRgb(front, BLACK, 0.34) : mixRgb(front, acc, 0.36)),
      };
    },
  };
}

function n(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** Parallelogram path for a flat isometric floor tile at baseline (L, B). */
export function isoFloorPath(L: number, B: number, w: number, dx: number, dy: number): string {
  return `M${n(L)} ${n(B)}L${n(L + dx)} ${n(B - dy)}L${n(L + w + dx)} ${n(B - dy)}L${n(L + w)} ${n(B)}Z`;
}

/** Front, top, and right-side SVG path strings for a shaded isometric block. */
export function isoBlockPaths(
  L: number,
  B: number,
  w: number,
  h: number,
  dx: number,
  dy: number
): {front: string; top: string; side: string; outline: string} {
  const topY = B - h;
  const backY = topY - dy;
  const rightX = L + w;
  const backRightX = rightX + dx;
  const backLeftX = L + dx;
  return {
    front: `M${n(L)} ${n(B)}H${n(rightX)}V${n(topY)}H${n(L)}Z`,
    top: `M${n(L)} ${n(topY)}L${n(backLeftX)} ${n(backY)}H${n(backRightX)}L${n(rightX)} ${n(topY)}Z`,
    side: `M${n(rightX)} ${n(B)}L${n(backRightX)} ${n(B - dy)}V${n(backY)}L${n(rightX)} ${n(topY)}Z`,
    outline: `M${n(L)} ${n(B)}H${n(rightX)}L${n(backRightX)} ${n(B - dy)}V${n(backY)}H${n(backLeftX)}L${n(L)} ${n(topY)}Z`,
  };
}

const VB_W = 360;
const VB_H = 222;
export const ISOMETRIC_HEATMAP_ASPECT = VB_W / VB_H;

const SX = 6.4;
const SY = 14.5;
const DX = 5.6;
const DY = 6.4;
const GAP = 5.6;
const CW = (VB_W - 6 * SX - DX + GAP) / 12;
const BLOCK_W = CW - GAP;
const BASE_Y = 220;
const MAX_H = 74;
/** The room one row of blocks needs above its floor line. */
const ROW_H = MAX_H + DY;
const PAGE_GLIDE_MS = 210;
/** How low the other days sink while one is open, so a day behind a tall block can be reached. */
const SUNK = 0.42;
const CALLOUT_WIDTH = 190;
const CALLOUT_LINE_TOP = 40;

/** The two sources in one accent: Anki the strong half of a column, WaniKani the light half. */
export const SOURCE_TONES = {anki: 0.6, wanikani: 0.3};
const OPEN_TONES = {anki: 1, wanikani: 0.46};
const SUNK_TONES = {anki: 0.34, wanikani: 0.15};

interface ActivityItem {
  cell: HeatmapCell;
  L: number;
  B: number;
  h: number;
  anki: number;
  total: number;
  missing: boolean;
  detail: string;
}

function countText(cell: HeatmapCell | null | undefined, unit: HeatmapCell["unit"]): string {
  return cell?.cards == null
    ? `${unit} unknown`
    : `${formatCount(cell.cards)} ${activityCountCaption(unit, cell.cards)}`;
}

/**
 * One weekday's blocks, growing from their own floor. Each row is its own drawing in a view that
 * scales: react-native-svg repaints a whole drawing when anything inside it moves.
 */
function BlockRow({
  baseline,
  entrance,
  focus,
  children,
}: {
  baseline: number;
  entrance: SharedValue<number>;
  /** 0 with every day at its height, 1 with these blocks sunk; absent for the open day. */
  focus?: SharedValue<number>;
  children: React.ReactNode;
}) {
  const delay = ((baseline - BASE_Y + 6 * SY) / (6 * SY)) * 0.42;
  const style = useAnimatedStyle(() => {
    const grown = Math.max(0.001, Math.min(1, (entrance.value - delay) / (1 - delay)));
    return {transform: [{scaleY: grown * (focus == null ? 1 : 1 - (1 - SUNK) * focus.value)}]};
  });
  return (
    <Animated.View style={[styles.blockRow, {top: `${((baseline - ROW_H) / VB_H) * 100}%`}, style]}>
      <Svg width="100%" height="100%" viewBox={`0 ${baseline - ROW_H} ${VB_W} ${ROW_H}`} preserveAspectRatio="none">
        {children}
      </Svg>
    </Animated.View>
  );
}

/** One day: Anki's block with WaniKani's on top of it. */
function DayColumn({
  item,
  tones,
  palette,
}: {
  item: ActivityItem;
  tones: {anki: number; wanikani: number};
  palette: IsometricPalette;
}) {
  const {colors} = useTheme();
  if (item.h <= 0) return null;
  const bottom = (item.h * item.anki) / item.total;
  const parts = [
    {key: "anki", height: bottom, base: item.B, shade: palette.tone(tones.anki)},
    {key: "wanikani", height: item.h - bottom, base: item.B - bottom, shade: palette.tone(tones.wanikani)},
  ].filter((part) => part.height > 0);
  return (
    <G>
      {parts.map((part, index) => {
        const paths = isoBlockPaths(item.L, part.base, BLOCK_W, part.height, DX, DY);
        return (
          <G key={part.key}>
            <Path d={paths.side} fill={part.shade.side} />
            <Path d={paths.front} fill={part.shade.front} />
            {index === parts.length - 1 && <Path d={paths.top} fill={part.shade.top} />}
          </G>
        );
      })}
      {item.missing && (
        <Path
          d={isoBlockPaths(item.L, item.B, BLOCK_W, item.h, DX, DY).outline}
          fill="none"
          stroke={colors.onSurfaceVariant}
          strokeWidth={0.8}
          strokeDasharray="2 2"
        />
      )}
    </G>
  );
}

/**
 * Twelve weeks of study as one landscape: a column per day, weeks left to right and Monday at the
 * back. The busiest day is lit and named until the reader opens another one.
 */
export function IsometricHeatmap({
  anki,
  wk,
  selectedDayAgo,
  onSelectDay,
  entrance,
  page,
}: {
  anki: HeatmapGrid | null;
  wk: HeatmapGrid | null;
  selectedDayAgo: number | null;
  onSelectDay: (daysAgo: number | null) => void;
  entrance: SharedValue<number>;
  page: number;
}): React.JSX.Element {
  const {colors, dark} = useTheme();
  const {fontScale} = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [box, setBox] = useState({width: 0, height: 0});

  const pageOffset = useSharedValue(0);
  const pageOpacity = useSharedValue(1);
  const prevPage = useRef(page);
  useEffect(() => {
    if (prevPage.current === page) return;
    const direction = page > prevPage.current ? -1 : 1;
    prevPage.current = page;
    if (reducedMotion) return;
    pageOffset.value = direction * 14;
    pageOpacity.value = 0.35;
    pageOffset.value = withTiming(0, {duration: PAGE_GLIDE_MS, easing: PAGE_EASING_REANIMATED});
    pageOpacity.value = withTiming(1, {duration: PAGE_GLIDE_MS, easing: PAGE_EASING_REANIMATED});
  }, [page, reducedMotion, pageOffset, pageOpacity]);

  const focus = useSharedValue(selectedDayAgo == null ? 0 : 1);
  useEffect(() => {
    const target = selectedDayAgo == null ? 0 : 1;
    focus.value = reducedMotion
      ? target
      : withTiming(target, {duration: MOVE_MS, easing: PAGE_EASING_REANIMATED});
  }, [selectedDayAgo, reducedMotion, focus]);
  // The day that closes last stays out of the sunken blocks, so it does not dip as they rise.
  const lastOpen = useRef<number | null>(null);
  if (selectedDayAgo != null) lastOpen.current = selectedDayAgo;
  const raised = lastOpen.current;

  const palette = useMemo(
    () => isometricPalette(colors.accent, colors.background, dark),
    [colors.accent, colors.background, dark]
  );
  const {rows, floors, plotted, busiest} = useMemo(() => {
    const floors = {known: "", unknown: ""};
    const rows = Array.from({length: 7}, (_, day) => {
      const baseline = BASE_Y - (6 - day) * SY;
      const items: ActivityItem[] = [];
      for (let week = 0; week < 12; week++) {
        const a = anki?.columns[week][day];
        const w = wk?.columns[week][day];
        const cell = a ?? w;
        if (!cell) continue;
        const L = week * CW + (6 - day) * SX;
        const missing = (anki != null && a?.cards == null) || (wk != null && w?.cards == null);
        floors[missing ? "unknown" : "known"] += isoFloorPath(L, baseline, BLOCK_W, DX, DY);
        const cards = a?.cards ?? 0;
        items.push({
          cell,
          L,
          B: baseline,
          h: 0,
          anki: cards,
          total: cards + (w?.cards ?? 0),
          missing,
          detail: [anki && countText(a, "cards"), wk && countText(w, "subjects")].filter(Boolean).join(" · "),
        });
      }
      return {baseline, items};
    });
    const plotted = rows.flatMap((row) => row.items);
    const busiest = plotted.reduce<ActivityItem | null>(
      (top, item) => (item.total > (top?.total ?? 0) ? item : top),
      null
    );
    for (const item of plotted) {
      item.h = item.total === 0 ? 0 : 3 + ((MAX_H - 3) * item.total) / busiest!.total;
    }
    return {rows, floors, plotted, busiest};
  }, [anki, wk]);
  const open = plotted.find((item) => item.cell.daysAgo === selectedDayAgo) ?? null;
  const named = open ?? busiest;

  const handlePress = (event: GestureResponderEvent) => {
    if (box.width <= 0) return;
    const x = (event.nativeEvent.locationX / box.width) * VB_W;
    const y = (event.nativeEvent.locationY / box.height) * VB_H;
    // Front blocks cover the ones behind, so they are asked first.
    const hit = [...plotted].reverse().find((item) => {
      const h = open == null || item === open ? item.h : item.h * SUNK;
      return x >= item.L - 1 && x <= item.L + BLOCK_W + DX && y >= item.B - h - DY - 2 && y <= item.B + 2;
    });
    onSelectDay(hit == null || hit === open ? null : hit.cell.daysAgo);
  };
  const step = (direction: 1 | -1) => {
    if (named == null) return;
    const next = plotted.find((item) => item.cell.daysAgo === named.cell.daysAgo - direction);
    if (next != null) onSelectDay(next.cell.daysAgo);
  };

  const plotStyle = useAnimatedStyle(() => ({
    opacity: pageOpacity.value,
    transform: [{translateX: pageOffset.value}],
  }));
  const calloutStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, (entrance.value - 0.8) / 0.2) * pageOpacity.value,
  }));

  const totals = [anki, wk]
    .map((grid) => grid && `${formatCount(grid.cards)} ${activityCountCaption(grid.unit, grid.cards)}`)
    .filter(Boolean)
    .join(", ");
  const calloutWidth = Math.min(box.width, CALLOUT_WIDTH * fontScale);
  const anchor = named == null ? 0 : ((named.L + (BLOCK_W + DX) / 2) / VB_W) * box.width;
  const calloutLeft = Math.max(0, Math.min(anchor - calloutWidth / 2, box.width - calloutWidth));
  // At either edge the words stay with the line instead of floating centred away from it.
  const calloutAlign =
    calloutLeft === 0 ? "left" : calloutLeft === box.width - calloutWidth ? "right" : "center";

  return (
    <Pressable
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Study activity, ${totals}`}
      accessibilityValue={{text: named == null ? "No study" : `${named.cell.date}, ${named.detail}`}}
      accessibilityActions={[{name: "increment"}, {name: "decrement"}]}
      onAccessibilityAction={(event) => step(event.nativeEvent.actionName === "increment" ? 1 : -1)}
      onPress={handlePress}
      onLayout={(event) => {
        const {width, height} = event.nativeEvent.layout;
        setBox((prev) => (prev.width === width && prev.height === height ? prev : {width, height}));
      }}
      style={styles.heatmap}
    >
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, plotStyle]}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`}>
          <Path d={floors.known} fill={palette.floor} />
          <Path d={floors.unknown} fill="none" stroke={colors.outlineVariant} />
          {open?.h === 0 && <Path d={isoFloorPath(open.L, open.B, BLOCK_W, DX, DY)} fill={colors.accent} />}
        </Svg>
        {rows.map(({baseline, items}) => {
          const split = items.findIndex((item) => item.cell.daysAgo === raised);
          const draw = (part: ActivityItem[]) =>
            part.map((item) => (
              <DayColumn
                key={item.cell.daysAgo}
                item={item}
                palette={palette}
                tones={item === named ? OPEN_TONES : open != null ? SUNK_TONES : SOURCE_TONES}
              />
            ));
          return (
            <React.Fragment key={baseline}>
              <BlockRow baseline={baseline} entrance={entrance} focus={focus}>
                {draw(split < 0 ? items : items.slice(0, split))}
              </BlockRow>
              {split >= 0 && (
                <>
                  <BlockRow baseline={baseline} entrance={entrance}>
                    {draw([items[split]])}
                  </BlockRow>
                  <BlockRow baseline={baseline} entrance={entrance} focus={focus}>
                    {draw(items.slice(split + 1))}
                  </BlockRow>
                </>
              )}
            </React.Fragment>
          );
        })}
      </Animated.View>
      {named != null && box.width > 0 && (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, calloutStyle]}>
          <View
            style={[
              styles.calloutLine,
              {
                left: anchor,
                top: CALLOUT_LINE_TOP * fontScale,
                height: Math.max(
                  0,
                  ((named.B - named.h - DY / 2) / VB_H) * box.height - CALLOUT_LINE_TOP * fontScale
                ),
                backgroundColor: colors.accent,
              },
            ]}
          />
          <View style={{position: "absolute", left: calloutLeft, width: calloutWidth}}>
            <Text style={[typeScale.bodySmall, {textAlign: calloutAlign, color: colors.onSurfaceVariant}]}>
              {named.cell.date}
            </Text>
            <Text style={[typeScale.labelLarge, {textAlign: calloutAlign, color: colors.accent}]}>
              {named.detail}
            </Text>
          </View>
        </Animated.View>
      )}
    </Pressable>
  );
}

const COLUMN_MAX_H = 92;
const COLUMN_W = 38;
const COLUMN_DX = 8;
const COLUMN_DY = 9;
const REST_TONE = 0.2;
/** A column chart's height at font scale 1: the count, the tallest column and the label. */
export const COLUMNS_HEIGHT = COLUMN_MAX_H + COLUMN_DY + 20 + 6 + 17 + 6;

export interface ChartColumn {
  key: string;
  label: string;
  value: number;
  /** The value as the chart writes it. */
  text: string;
  /** The accent strength, 0 to 1. */
  strength: number;
  spoken?: string;
}

/** A few labelled columns on one floor, in the same light as the study landscape. */
export function ColumnChart({
  columns,
  whole,
  entrance,
}: {
  columns: ChartColumn[];
  /** The value of a full column: what a column lacks of it is drawn as a pale block on top. */
  whole?: number;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors, dark} = useTheme();
  const palette = isometricPalette(colors.accent, colors.background, dark);
  const peak = whole ?? Math.max(1, ...columns.map((column) => column.value));
  const grow = useAnimatedStyle(() => ({transform: [{scaleY: Math.max(0.001, entrance.value)}]}));
  const appear = useAnimatedStyle(() => ({opacity: entrance.value}));
  return (
    <View style={styles.columns}>
      {columns.map((column) => {
        const h = column.value <= 0 ? 0 : Math.max(3, (COLUMN_MAX_H * column.value) / peak);
        const rest = whole == null || h === 0 ? 0 : COLUMN_MAX_H - h;
        const height = h + rest + COLUMN_DY;
        const paths = isoBlockPaths(0, height, COLUMN_W, h, COLUMN_DX, COLUMN_DY);
        const shade = palette.tone(column.strength);
        const restPaths = isoBlockPaths(0, height - h, COLUMN_W, rest, COLUMN_DX, COLUMN_DY);
        const restShade = palette.tone(REST_TONE);
        return (
          <View
            key={column.key}
            accessible
            accessibilityLabel={column.spoken ?? `${column.label}, ${column.text}`}
            style={styles.column}
          >
            <Animated.Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[typeScale.labelLarge, {color: colors.onSurface}, appear]}
            >
              {column.text}
            </Animated.Text>
            <Animated.View style={[styles.columnBlock, {height}, grow]}>
              <Svg width={COLUMN_W + COLUMN_DX} height={height}>
                {h === 0 ? (
                  <Path d={isoFloorPath(0, height, COLUMN_W, COLUMN_DX, COLUMN_DY)} fill={palette.floor} />
                ) : (
                  <>
                    <Path d={paths.side} fill={shade.side} />
                    <Path d={paths.front} fill={shade.front} />
                    {rest > 0 ? (
                      <>
                        <Path d={restPaths.side} fill={restShade.side} />
                        <Path d={restPaths.front} fill={restShade.front} />
                        <Path d={restPaths.top} fill={restShade.top} />
                      </>
                    ) : (
                      <Path d={paths.top} fill={shade.top} />
                    )}
                  </>
                )}
              </Svg>
            </Animated.View>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}
            >
              {column.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  heatmap: {width: "100%", aspectRatio: ISOMETRIC_HEATMAP_ASPECT},
  blockRow: {position: "absolute", width: "100%", height: `${(ROW_H / VB_H) * 100}%`, transformOrigin: "bottom"},
  calloutLine: {position: "absolute", width: 1},
  columns: {flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: spacing.xs},
  column: {flex: 1, minWidth: 0, alignItems: "center", gap: 6},
  columnBlock: {width: COLUMN_W + COLUMN_DX, transformOrigin: "bottom"},
});
