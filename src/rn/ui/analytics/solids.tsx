/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The page's own objects, one per section and all in the light of the study landscape: a deck for
 * Anki's collection, a board for WaniKani's levels, a cube for accuracy and a ridge for level times.
 */
import React from "react";
import {StyleSheet, Text, View} from "react-native";
import Svg, {Path} from "react-native-svg";
import Animated, {useAnimatedStyle, type SharedValue} from "react-native-reanimated";
import {useTheme} from "../theme";
import {spacing, typeScale} from "../tokens";
import {isoBlockPaths, isoFloorPath, isometricPalette, type BlockShade, type IsometricPalette} from "./isometric";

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

/** A drawing with its figures listed beside it, in the drawing's own order from top to bottom. */
function Figures({figures, children}: {figures: Figure[]; children: React.ReactNode}) {
  const {colors} = useTheme();
  return (
    <View style={styles.figures}>
      {children}
      <View style={styles.list}>
        {figures.map((figure) => (
          <View key={figure.key} accessible accessibilityLabel={`${figure.label}, ${figure.text}`} style={styles.listRow}>
            {figure.swatch != null && <View style={[styles.swatch, {backgroundColor: figure.swatch}]} />}
            <Text numberOfLines={1} style={[typeScale.bodySmall, styles.listLabel, {color: colors.onSurfaceVariant}]}>
              {figure.label}
            </Text>
            <Text style={[typeScale.labelLarge, {color: colors.onSurface}]}>{figure.text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const DECK_W = 136;
const DECK_HALF = DECK_W / 2;
const DECK_RISE = 32;
const DECK_THICK = 46;
const DECK_GAP = 11;
/** The full deck's height, kept whatever the counts are so the page never moves. */
const DECK_HEIGHT = 2 * DECK_RISE + DECK_THICK + 3 * DECK_GAP + 5;

export interface DeckLayer {
  key: string;
  label: string;
  count: number;
  text: string;
  /** The accent strength, 0 to 1. */
  strength: number;
}

/** Parts of one collection as the layers of a deck, each as thick as its share. */
export function DeckChart({layers, entrance}: {layers: DeckLayer[]; entrance: SharedValue<number>}): React.JSX.Element {
  const palette = usePalette();
  const total = Math.max(1, layers.reduce((sum, layer) => sum + layer.count, 0));
  const plates: {layer: DeckLayer; shade: BlockShade; thick: number; top: number}[] = [];
  let top = 0;
  for (const layer of layers) {
    const thick = layer.count <= 0 ? 0 : Math.max(2.5, (DECK_THICK * layer.count) / total);
    plates.push({layer, shade: palette.tone(layer.strength), thick, top});
    if (thick > 0) top += thick + DECK_GAP;
  }
  const inset = (DECK_HEIGHT - 2 * DECK_RISE - Math.max(0, top - DECK_GAP)) / 2;
  return (
    <Figures
      figures={plates.map(({layer, shade}) => ({key: layer.key, label: layer.label, text: layer.text, swatch: shade.front}))}
    >
      <View style={{width: DECK_W, height: DECK_HEIGHT}}>
        {[...plates].reverse().map((plate, index, all) =>
          plate.thick > 0 ? (
            <DeckPlate key={plate.layer.key} {...plate} top={inset + plate.top} lift={all.length - 1 - index} entrance={entrance} />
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
  entrance,
}: {
  shade: BlockShade;
  thick: number;
  top: number;
  lift: number;
  entrance: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, entrance.value * 3),
    transform: [{translateY: (1 - entrance.value) * -DECK_GAP * lift}],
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

const BOARD_W = 360;
const BOARD_COLUMNS = 12;
const BOARD_ROW = 21;
const BOARD_DX = 6;
const BOARD_DY = 9;
const BOARD_GAP = 5;
const BOARD_PEAK = 32;
const BOARD_DONE = 7;

function boardHeight(levels: number): number {
  return BOARD_PEAK + BOARD_DY + (Math.ceil(levels / BOARD_COLUMNS) - 1) * BOARD_ROW + 1;
}

/** Every level as a tile: the ones behind the reader raised, the one they are on standing out. */
export function LevelBoard({level, levels, entrance}: {level: number; levels: number; entrance: SharedValue<number>}): React.JSX.Element {
  const palette = usePalette();
  const rows = Math.ceil(levels / BOARD_COLUMNS);
  const height = boardHeight(levels);
  const pitch = (BOARD_W - BOARD_DX - (rows - 1) * BOARD_DX + BOARD_GAP) / BOARD_COLUMNS;
  const done = palette.tone(0.6);
  const now = palette.tone(1);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, entrance.value * 2),
    transform: [{scaleY: 0.3 + 0.7 * entrance.value}],
  }));
  return (
    <Animated.View
      accessible
      accessibilityLabel={`Level ${level} of ${levels}`}
      style={[styles.board, {aspectRatio: BOARD_W / height}, style]}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${BOARD_W} ${height}`}>
        {Array.from({length: levels}, (_, index) => {
          const row = Math.floor(index / BOARD_COLUMNS);
          const x = (index % BOARD_COLUMNS) * pitch + (rows - 1 - row) * BOARD_DX;
          const y = height - 1 - (rows - 1 - row) * BOARD_ROW;
          const w = pitch - BOARD_GAP;
          if (index >= level) {
            return <Path key={index} d={isoFloorPath(x, y, w, BOARD_DX, BOARD_DY)} fill={palette.floor} />;
          }
          const current = index === level - 1;
          const shade = current ? now : done;
          const paths = isoBlockPaths(x, y, w, current ? BOARD_PEAK : BOARD_DONE, BOARD_DX, BOARD_DY);
          return (
            <React.Fragment key={index}>
              <Path d={paths.side} fill={shade.side} />
              <Path d={paths.front} fill={shade.front} />
              <Path d={paths.top} fill={shade.top} />
            </React.Fragment>
          );
        })}
      </Svg>
    </Animated.View>
  );
}

const CUBE_SIDE = 5;
const CUBE_LAYERS = 4;
const CUBE_HW = 13;
const CUBE_HH = 6.5;
const CUBE_V = 14;
const CUBE_LIFT = 44;
const CUBE_W = 2 * CUBE_SIDE * CUBE_HW;
/** The cube without the lifted pieces. */
const CUBE_H = 2 * CUBE_SIDE * CUBE_HH + CUBE_LAYERS * CUBE_V;

type Cell = readonly [number, number, number];
const cellKey = (i: number, j: number, k: number) => `${i},${j},${k}`;

/** A hundred cells, from the corner nearest the reader to the one farthest away. */
const CUBE_CELLS: Cell[] = Array.from({length: CUBE_SIDE * CUBE_SIDE * CUBE_LAYERS}, (_, index): Cell => [
  index % CUBE_SIDE,
  Math.floor(index / CUBE_SIDE) % CUBE_SIDE,
  Math.floor(index / (CUBE_SIDE * CUBE_SIDE)),
]).sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));

/** The faces of a set of cells that nothing in the set covers, one path per direction. */
function cellFaces(cells: Cell[]): {front: string; side: string; top: string} {
  const held = new Set(cells.map(([i, j, k]) => cellKey(i, j, k)));
  const at = (i: number, j: number, z: number) =>
    [CUBE_W / 2 + (j - i) * CUBE_HW, CUBE_H - (i + j) * CUBE_HH - z * CUBE_V] as const;
  const faces = {front: "", side: "", top: ""};
  for (const [i, j, k] of cells) {
    const z = CUBE_LAYERS - k;
    if (!held.has(cellKey(i, j - 1, k))) {
      faces.front += polygon([at(i, j, z - 1), at(i + 1, j, z - 1), at(i + 1, j, z), at(i, j, z)]);
    }
    if (!held.has(cellKey(i - 1, j, k))) {
      faces.side += polygon([at(i, j, z - 1), at(i, j + 1, z - 1), at(i, j + 1, z), at(i, j, z)]);
    }
    if (!held.has(cellKey(i, j, k - 1))) {
      faces.top += polygon([at(i, j, z), at(i + 1, j, z), at(i + 1, j + 1, z), at(i, j + 1, z)]);
    }
  }
  return faces;
}

const CUBE_FLOOR = polygon([
  [CUBE_W / 2, CUBE_H],
  [0, CUBE_H - CUBE_SIDE * CUBE_HH],
  [CUBE_W / 2, CUBE_H - 2 * CUBE_SIDE * CUBE_HH],
  [CUBE_W, CUBE_H - CUBE_SIDE * CUBE_HH],
]);

/** An accuracy as a cube of a hundred answers, the wrong ones lifted off its corner. */
export function AccuracyCube({
  share,
  figures,
  entrance,
}: {
  /** Null when nothing was answered yet; the cube is then only its floor. */
  share: number | null;
  figures: Figure[];
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  const palette = usePalette();
  const wrong = share == null ? 0 : 100 - Math.round(share * 100);
  const right = share == null ? [] : CUBE_CELLS.slice(wrong);
  const appear = useAnimatedStyle(() => ({opacity: Math.min(1, entrance.value * 3)}));
  const lift = useAnimatedStyle(() => ({
    opacity: Math.min(1, entrance.value * 3),
    transform: [{translateY: CUBE_LIFT * (1 - Math.max(0, (entrance.value - 0.35) / 0.65))}],
  }));
  const solid = (cells: Cell[], shade: BlockShade) => {
    const faces = cellFaces(cells);
    return (
      <Svg width={CUBE_W} height={CUBE_H}>
        <Path d={faces.front} fill={shade.front} stroke={colors.background} strokeWidth={0.7} />
        <Path d={faces.side} fill={shade.side} stroke={colors.background} strokeWidth={0.7} />
        <Path d={faces.top} fill={shade.top} stroke={colors.background} strokeWidth={0.7} />
      </Svg>
    );
  };
  return (
    <Figures figures={figures}>
      <View style={{width: CUBE_W, height: CUBE_H + CUBE_LIFT}}>
        <Svg width={CUBE_W} height={CUBE_H} style={[styles.plate, {top: CUBE_LIFT}]}>
          <Path d={CUBE_FLOOR} fill={palette.floor} />
        </Svg>
        <Animated.View style={[styles.plate, {top: CUBE_LIFT}, appear]}>
          {solid(right, palette.tone(1))}
        </Animated.View>
        <Animated.View style={[styles.plate, {top: 0}, lift]}>
          {solid(CUBE_CELLS.slice(0, wrong), palette.tone(0.42))}
        </Animated.View>
      </View>
    </Figures>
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

/** A row of counts, each over its name. */
export function CountRow({figures}: {figures: Figure[]}): React.JSX.Element {
  const {colors} = useTheme();
  return (
    <View style={styles.counts}>
      {figures.map((figure) => (
        <View key={figure.key} accessible accessibilityLabel={`${figure.label}, ${figure.text}`} style={styles.count}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[typeScale.labelLarge, {color: colors.onSurface}]}>
            {figure.text}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[typeScale.bodySmall, {color: colors.onSurfaceVariant}]}
          >
            {figure.label}
          </Text>
        </View>
      ))}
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
    deck: Math.max(DECK_HEIGHT, list(4)),
    board: (width * boardHeight(60)) / BOARD_W + spacing.l + 37 * fontScale,
    cube: metrics + Math.max(CUBE_H + CUBE_LIFT, list(5)),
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
  board: {width: "100%", transformOrigin: "bottom"},
  counts: {flexDirection: "row", gap: spacing.xs},
  count: {flex: 1, minWidth: 0, alignItems: "center"},
  ridgeBlock: {gap: 6},
  ridge: {width: "100%", aspectRatio: RIDGE_W / RIDGE_H},
  ridgeGrow: {transformOrigin: "bottom"},
  ridgeValue: {position: "absolute", textAlign: "center"},
  ridgeLabels: {flexDirection: "row", paddingRight: `${(RIDGE_DX / RIDGE_W) * 100}%`},
  ridgeLabel: {flex: 1, textAlign: "center"},
});
