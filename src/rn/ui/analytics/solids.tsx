/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The page's own objects, one per section and all in the light of the study landscape: a deck for
 * a service's collection, a bar for accuracy and a ridge for level times.
 */
import React, {useEffect, useRef} from "react";
import {StyleSheet, Text, View} from "react-native";
import Svg, {Path} from "react-native-svg";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import {useTheme} from "../theme";
import {PAGE_EASING_REANIMATED, spacing, typeScale} from "../tokens";
import {isoBlockPaths, isometricPalette, type BlockShade, type IsometricPalette} from "./isometric";
import {formatCount} from "./model";

function usePalette(): IsometricPalette {
  const {colors, dark} = useTheme();
  return isometricPalette(colors.accent, colors.background, dark);
}

function polygon(points: readonly (readonly [number, number])[]): string {
  return `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`;
}

export interface Figure {
  key: string;
  label: string;
  text: string;
  /** The colour this figure has in the drawing beside it. */
  swatch?: string;
}

function FigureRow({figure: {label, text, swatch}}: {figure: Figure}) {
  const {colors} = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}, ${text}`} style={styles.listRow}>
      {swatch != null && <View style={[styles.swatch, {backgroundColor: swatch}]} />}
      <Text numberOfLines={1} style={[typeScale.bodySmall, styles.listLabel, {color: colors.onSurfaceVariant}]}>
        {label}
      </Text>
      <Text style={[typeScale.labelLarge, {color: colors.onSurface}]}>{text}</Text>
    </View>
  );
}

/** A drawing with its figures listed beside it, in the drawing's own order from top to bottom. */
function Figures({figures, children}: {figures: Figure[]; children: React.ReactNode}) {
  return (
    <View style={styles.figures}>
      {children}
      <View style={styles.list}>
        {figures.map((figure) => (
          <FigureRow key={figure.key} figure={figure} />
        ))}
      </View>
    </View>
  );
}

const FAN_MS = 420;
const DECK_W = 136;
const DECK_HALF = DECK_W / 2;
const DECK_RISE = 32;
const DECK_THICK = 46;
/** The air in the whole deck, shared between its layers. */
const DECK_AIR = 36;
/** The full deck's height, kept whatever the counts are so the page never moves. */
const DECK_HEIGHT = 2 * DECK_RISE + DECK_THICK + DECK_AIR + 5;

export interface DeckLayer {
  key: string;
  label: string;
  count: number;
  text: string;
  /** The accent strength, 0 to 1. */
  strength: number;
}

/** Parts of one collection as the layers of a deck, each as thick as its share. */
export function DeckChart({
  name,
  layers,
  entrance,
}: {
  /** Whose deck this is; a new name fans the layers out again. */
  name: string;
  layers: DeckLayer[];
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const fan = useSharedValue(1);
  const shown = useRef(name);
  useEffect(() => {
    if (shown.current === name) return;
    shown.current = name;
    if (reducedMotion) return;
    fan.value = 0;
    fan.value = withTiming(1, {duration: FAN_MS, easing: PAGE_EASING_REANIMATED});
  }, [name, reducedMotion, fan]);
  const gap = DECK_AIR / Math.max(1, layers.length - 1);
  const total = Math.max(1, layers.reduce((sum, layer) => sum + layer.count, 0));
  const plates: {layer: DeckLayer; shade: BlockShade; thick: number; top: number}[] = [];
  let top = 0;
  for (const layer of layers) {
    const thick = layer.count <= 0 ? 0 : Math.max(2.5, (DECK_THICK * layer.count) / total);
    plates.push({layer, shade: palette.tone(layer.strength), thick, top});
    if (thick > 0) top += thick + gap;
  }
  const inset = (DECK_HEIGHT - 2 * DECK_RISE - Math.max(0, top - gap)) / 2;
  return (
    <Figures
      figures={plates.map(({layer, shade}) => ({key: layer.key, label: layer.label, text: layer.text, swatch: shade.front}))}
    >
      <View style={{width: DECK_W, height: DECK_HEIGHT}}>
        {[...plates].reverse().map((plate, index, all) =>
          plate.thick > 0 ? (
            <DeckPlate key={plate.layer.key} {...plate} top={inset + plate.top} lift={gap * (all.length - 1 - index)} fan={fan} entrance={entrance} />
          ) : null
        )}
      </View>
    </Figures>
  );
}

function DeckPlate({
  shade,
  thick,
  top,
  lift,
  fan,
  entrance,
}: {
  shade: BlockShade;
  thick: number;
  top: number;
  /** How far this layer rises from the closed deck. */
  lift: number;
  fan: SharedValue<number>;
  entrance: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, entrance.value * 3),
    transform: [{translateY: (1 - Math.min(entrance.value, fan.value)) * lift}],
  }));
  const height = 2 * DECK_RISE + thick;
  return (
    <Animated.View style={[styles.plate, {top}, style]}>
      <Svg width={DECK_W} height={height}>
        <Path
          d={polygon([[0, DECK_RISE], [DECK_HALF, 2 * DECK_RISE], [DECK_HALF, height], [0, DECK_RISE + thick]])}
          fill={shade.front}
        />
        <Path
          d={polygon([[DECK_W, DECK_RISE], [DECK_HALF, 2 * DECK_RISE], [DECK_HALF, height], [DECK_W, DECK_RISE + thick]])}
          fill={shade.side}
        />
        <Path d={polygon([[DECK_HALF, 0], [DECK_W, DECK_RISE], [DECK_HALF, 2 * DECK_RISE], [0, DECK_RISE]])} fill={shade.top} />
      </Svg>
    </Animated.View>
  );
}

const BAR_W = 360;
const BAR_H = 30;
const BAR_DX = 9;
const BAR_DY = 8;

/** One bar for every answer given: the right ones solid, the wrong ones the pale end of it. */
export function AnswerBar({
  right,
  wrong,
  entrance,
}: {
  right: number;
  wrong: number;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  const palette = usePalette();
  const total = right + wrong;
  const length = BAR_W - BAR_DX;
  const solid = total === 0 ? 0 : (length * right) / total;
  const base = BAR_H + BAR_DY;
  const rightShade = palette.tone(1);
  const wrongShade = palette.tone(0.24);
  const rest = isoBlockPaths(solid, base, length - solid, BAR_H, BAR_DX, BAR_DY);
  const done = isoBlockPaths(0, base, solid, BAR_H, BAR_DX, BAR_DY);
  const grow = useAnimatedStyle(() => ({transform: [{scaleX: Math.max(0.001, entrance.value)}]}));
  const side = (count: number, word: string, swatch: string) => (
    <View style={styles.answerKey}>
      <View style={[styles.swatch, {backgroundColor: swatch}]} />
      <Text style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}>
        <Text style={[typeScale.labelLarge, {color: colors.onSurface}]}>{formatCount(count)}</Text> {word}
      </Text>
    </View>
  );
  return (
    <View accessible accessibilityLabel={`${formatCount(right)} right, ${formatCount(wrong)} wrong`} style={styles.answers}>
      <Animated.View style={[styles.answerBar, grow]}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${BAR_W} ${base}`}>
          {wrong > 0 && (
            <>
              <Path d={rest.side} fill={wrongShade.side} />
              <Path d={rest.front} fill={wrongShade.front} />
              <Path d={rest.top} fill={wrongShade.top} />
            </>
          )}
          {right > 0 && (
            <>
              {wrong === 0 && <Path d={done.side} fill={rightShade.side} />}
              <Path d={done.front} fill={rightShade.front} />
              <Path d={done.top} fill={rightShade.top} />
            </>
          )}
        </Svg>
      </Animated.View>
      <View style={styles.answerKeys}>
        {side(right, "right", rightShade.front)}
        {side(wrong, "wrong", wrongShade.front)}
      </View>
    </View>
  );
}

/** Figures in two named columns, side by side. */
export function FigureColumns({columns}: {columns: {title: string; figures: Figure[]}[]}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View style={styles.columns}>
      {columns.map((column, index) => (
        <View
          key={column.title}
          style={[styles.column, index > 0 && [styles.columnRule, {borderLeftColor: colors.outlineVariant}]]}
        >
          <Text style={[typeScale.labelMedium, {color: colors.onSurface}]}>{column.title}</Text>
          {column.figures.map((figure) => (
            <FigureRow key={figure.key} figure={figure} />
          ))}
        </View>
      ))}
    </View>
  );
}

const RIDGE_W = 360;
const RIDGE_H = 112;
const RIDGE_DX = 14;
const RIDGE_DY = 11;
const RIDGE_PEAK = 72;

export interface RidgePoint {
  key: string;
  label: string;
  value: number;
  text: string;
  spoken: string;
}

/** A few values in order as one ridge, the last stretch in the full accent. */
export function RidgeChart({points, entrance}: {points: RidgePoint[]; entrance: SharedValue<number>}): React.JSX.Element {
  const {colors} = useTheme();
  const palette = usePalette();
  const peak = Math.max(1, ...points.map((point) => point.value));
  const slot = (RIDGE_W - RIDGE_DX) / points.length;
  const summits = points.map((point, index) => [slot * (index + 0.5), RIDGE_H - (RIDGE_PEAK * point.value) / peak] as const);
  // The ridge runs level to both edges, so one level alone still draws a solid.
  const line = [[0, summits[0][1]] as const, ...summits, [RIDGE_W - RIDGE_DX, summits[summits.length - 1][1]] as const];
  const grow = useAnimatedStyle(() => ({transform: [{scaleY: Math.max(0.001, entrance.value)}]}));
  const appear = useAnimatedStyle(() => ({opacity: entrance.value}));
  const end = line[line.length - 1];
  return (
    <View style={styles.ridgeBlock}>
      <View style={styles.ridge}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.ridgeGrow, grow]}>
          <Svg width="100%" height="100%" viewBox={`0 0 ${RIDGE_W} ${RIDGE_H}`}>
            <Path
              d={polygon([end, [end[0] + RIDGE_DX, end[1] - RIDGE_DY], [end[0] + RIDGE_DX, RIDGE_H - RIDGE_DY], [end[0], RIDGE_H]])}
              fill={palette.tone(1).side}
            />
            {line.slice(1).map((to, index) => {
              const from = line[index];
              const shade = palette.tone(index >= points.length - 1 ? 1 : 0.4);
              return (
                <React.Fragment key={index}>
                  <Path
                    d={polygon([from, to, [to[0] + RIDGE_DX, to[1] - RIDGE_DY], [from[0] + RIDGE_DX, from[1] - RIDGE_DY]])}
                    fill={to[1] < from[1] ? shade.side : shade.top}
                    stroke={to[1] < from[1] ? shade.side : shade.top}
                    strokeWidth={0.5}
                  />
                  <Path d={polygon([from, to, [to[0], RIDGE_H], [from[0], RIDGE_H]])} fill={shade.front} stroke={shade.front} strokeWidth={0.5} />
                </React.Fragment>
              );
            })}
          </Svg>
        </Animated.View>
        {points.map((point, index) => (
          <Animated.Text
            key={point.key}
            accessibilityLabel={point.spoken}
            numberOfLines={1}
            style={[
              typeScale.labelLarge,
              styles.ridgeValue,
              {
                left: `${((summits[index][0] - slot / 2 + RIDGE_DX / 2) / RIDGE_W) * 100}%`,
                width: `${(slot / RIDGE_W) * 100}%`,
                bottom: `${((RIDGE_H - summits[index][1] + RIDGE_DY + 3) / RIDGE_H) * 100}%`,
                color: colors.onSurface,
              },
              appear,
            ]}
          >
            {point.text}
          </Animated.Text>
        ))}
      </View>
      <View style={styles.ridgeLabels}>
        {points.map((point) => (
          <Text
            key={point.key}
            accessible={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[typeScale.bodySmall, styles.ridgeLabel, {color: colors.onSurfaceVariant}]}
          >
            {point.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

/**
 * The height each section's numbers take, so its loading state holds the same room and the page does
 * not move when they arrive.
 */
export function solidHeights(width: number, fontScale: number) {
  const list = (rows: number) => rows * 20 * fontScale + (rows - 1) * spacing.s;
  const metrics = 45 * fontScale + 5 + spacing.s + spacing.m;
  return {
    ankiDeck: Math.max(DECK_HEIGHT, list(4)),
    waniKaniDeck: Math.max(DECK_HEIGHT, list(5)),
    accuracy:
      24 * fontScale +
      (width * (BAR_H + BAR_DY)) / BAR_W +
      spacing.s +
      (20 + 18 + 3 * 20) * fontScale +
      3 * spacing.s +
      2 * spacing.l,
    ridge: metrics + (width * RIDGE_H) / RIDGE_W + 6 + 17 * fontScale,
  };
}

const styles = StyleSheet.create({
  figures: {flexDirection: "row", alignItems: "center", gap: spacing.xl},
  list: {flex: 1, minWidth: 0, gap: spacing.s},
  listRow: {flexDirection: "row", alignItems: "center", gap: spacing.s},
  listLabel: {flex: 1, minWidth: 0},
  swatch: {width: 10, height: 10, borderRadius: 3},
  plate: {position: "absolute", left: 0},
  answers: {gap: spacing.s},
  answerBar: {width: "100%", aspectRatio: BAR_W / (BAR_H + BAR_DY), transformOrigin: "left"},
  answerKeys: {flexDirection: "row", justifyContent: "space-between"},
  answerKey: {flexDirection: "row", alignItems: "center", gap: spacing.s},
  columns: {flexDirection: "row"},
  column: {flex: 1, minWidth: 0, gap: spacing.s, paddingRight: spacing.l},
  columnRule: {borderLeftWidth: 1, paddingLeft: spacing.l, paddingRight: 0},
  ridgeBlock: {gap: 6},
  ridge: {width: "100%", aspectRatio: RIDGE_W / RIDGE_H},
  ridgeGrow: {transformOrigin: "bottom"},
  ridgeValue: {position: "absolute", textAlign: "center"},
  ridgeLabels: {flexDirection: "row", paddingRight: `${(RIDGE_DX / RIDGE_W) * 100}%`},
  ridgeLabel: {flex: 1, textAlign: "center"},
});
