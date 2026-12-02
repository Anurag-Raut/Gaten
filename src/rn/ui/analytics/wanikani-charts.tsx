/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The two WaniKani pieces of the Analytics page that read the account's own queue and its trouble
 * spots: the hourly forecast and the leech list. Both follow the page's rules — one accent hue at a
 * few strengths, no cards, 1 dp rules, an unknown figure drawn as unknown and never as zero — and both
 * are presentational: the numbers and the words come from `model.ts`.
 *
 * Meaning and Reading keep the two task colours the review screens use (teal and violet), because
 * they are the same two things here, and the page's accent never stands in for them.
 */
import React, {useEffect, useMemo, useState} from "react";
import {StyleSheet, Text, View, useWindowDimensions} from "react-native";
import Animated, {useAnimatedStyle, type SharedValue} from "react-native-reanimated";
import * as GatenWaniKani from "../../native/GatenWaniKani";
import {GatenCardWebView} from "../../native/GatenCardWebView";
import {svgDocument} from "../wanikani/WaniKaniPanel";
import {useTheme} from "../theme";
import {PressableScale} from "../PressableScale";
import {spacing, typeScale} from "../tokens";
import {
  forecastShare,
  type Forecast,
  type ForecastHour,
  type LeechRow,
  type LeechTarget,
} from "./model";

/** The accent strengths a column is drawn at, from the quietest hour to the busiest. */
const FORECAST_INTENSITY = [0.2, 0.42, 0.67, 1] as const;

/** The plot's height in dp, and the shortest a real zero is drawn so it is still a visible hour. */
const PLOT_HEIGHT = 96;
const ZERO_STUB = 2;
/** The outlined box an hour the snapshot does not cover is drawn as. */
const UNKNOWN_HEIGHT = 10;

/** Which of the four strengths a column is: its share of the busiest hour, in quarters. */
export function forecastStrength(share: number): number {
  if (share > 0.75) return FORECAST_INTENSITY[3];
  if (share > 0.5) return FORECAST_INTENSITY[2];
  if (share > 0.25) return FORECAST_INTENSITY[1];
  return FORECAST_INTENSITY[0];
}

function Column({
  hour,
  peak,
  entrance,
}: {
  hour: ForecastHour;
  peak: number;
  entrance: SharedValue<number>;
}) {
  const {colors} = useTheme();
  const share = forecastShare(hour, peak);
  const target =
    share == null ? 0 : share === 0 || hour.count === 0 ? ZERO_STUB : Math.max(ZERO_STUB, share * PLOT_HEIGHT);
  const style = useAnimatedStyle(() => ({height: Math.max(ZERO_STUB, target * entrance.value)}));
  if (share == null) {
    // Not in the snapshot: an outlined, unfilled box. It is the same "unknown" the heatmap draws.
    return (
      <View style={styles.column}>
        <View
          style={[styles.unknown, {borderColor: colors.outlineVariant}]}
          testID="forecast-unknown-hour"
        />
      </View>
    );
  }
  if (hour.count === 0) {
    // A real zero: WaniKani answered the hour and nothing is due. A hairline stub, never absent.
    return (
      <View style={styles.column}>
        <View
          style={[styles.stub, {backgroundColor: colors.outlineVariant}]}
          testID="forecast-zero-hour"
        />
      </View>
    );
  }
  return (
    <View style={styles.column}>
      <Animated.View
        testID="forecast-hour"
        style={[styles.bar, {backgroundColor: colors.accent, opacity: forecastStrength(share)}, style]}
      />
    </View>
  );
}

/**
 * The next 24 hours as 25 columns, the current hour first. Heights are against the busiest known
 * hour, strengths are quarters of it, and an hour the snapshot does not cover is an outlined box.
 */
export function ForecastChart({
  forecast,
  entrance,
}: {
  forecast: Forecast;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors} = useTheme();
  const peak = forecast.peak?.count ?? 0;
  const ticks = forecast.hours.filter((_, index) => index % 6 === 0);
  const known = forecast.hours.filter((hour) => hour.count != null).length;
  const spoken =
    `Reviews due now and over the next 24 hours: ${forecast.total}${forecast.partial ? " or more" : ""}.` +
    (forecast.hours[0].count != null ? ` ${forecast.hours[0].count} available now.` : "") +
    (forecast.peak != null ? ` Busiest hour ${forecast.peak.clock}, ${forecast.peak.count} reviews.` : "") +
    (forecast.partial ? ` ${forecast.hours.length - known} hours are not in the last read.` : "");
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken}>
      <View style={[styles.plot, {borderBottomColor: colors.outlineVariant}]}>
        {forecast.hours.map((hour) => (
          <Column key={hour.at} hour={hour} peak={peak} entrance={entrance} />
        ))}
      </View>
      <View style={styles.ticks}>
        {ticks.map((hour) => (
          <Text
            key={hour.at}
            numberOfLines={1}
            style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}
          >
            {hour.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

/**
 * The glyph of one leech: its characters, or — for a radical that has none — the drawing WaniKani
 * keeps, loaded through the same reference lookup the review screens use. While it is on its way the
 * slot is simply empty; a drawing that never arrives leaves the meaning to name the row.
 */
function LeechGlyph({row}: {row: LeechRow}) {
  const {colors, dark} = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!row.drawn) {
      return;
    }
    let cancelled = false;
    void GatenWaniKani.lookupRadical(row.subjectId)
      .then((result) => {
        if (cancelled) return;
        setSvg(
          result.status === "available" && result.subject.kind === "radical"
            ? result.subject.svg ?? null
            : null
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [row.drawn, row.subjectId]);
  const document = useMemo(() => (svg == null ? null : svgDocument(svg, dark)), [svg, dark]);
  if (row.drawn) {
    return (
      <View style={styles.glyphBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {document == null ? null : (
          <GatenCardWebView
            document={document}
            backgroundColor={colors.background}
            mode="svg"
            style={styles.glyphDrawing}
          />
        )}
      </View>
    );
  }
  return (
    <View style={styles.glyphBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        style={[typeScale.glyphMedium, {color: colors.onSurface, textAlign: "center"}]}
      >
        {row.characters ?? "—"}
      </Text>
    </View>
  );
}

/**
 * The leech list: a flat run of rows divided by 1 dp rules, no card around any of it. Each row is the
 * subject's glyph, its meaning over its kind, the side it fails on in that side's task colour, and
 * the accuracy of that side as one small figure.
 */
export function LeechList({
  rows,
  onOpen,
}: {
  rows: LeechRow[];
  /** Opens a row's reference page. A row with no target is not a button, whatever this does. */
  onOpen?: (target: LeechTarget) => void;
}): React.JSX.Element {
  const {colors} = useTheme();
  const {fontScale} = useWindowDimensions();
  return (
    <View>
      {rows.map((row, index) => {
        const rowStyle = [
          styles.leechRow,
          index > 0 && {borderTopWidth: 1, borderTopColor: colors.outlineVariant},
          {minHeight: Math.ceil(56 * Math.min(fontScale, 1.6))},
        ];
        const content = (
          <>
            <LeechGlyph row={row} />
            <View style={styles.leechBody}>
              <Text numberOfLines={1} style={[typeScale.bodyMedium, {color: colors.onSurface}]}>
                {row.meaning}
              </Text>
              <Text numberOfLines={1} style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                {row.kindLabel}
              </Text>
            </View>
            <View style={styles.leechSide}>
              <Text
                numberOfLines={1}
                style={[
                  typeScale.labelMedium,
                  {color: row.side === "reading" ? colors.reviewReading : colors.reviewMeaning},
                ]}
              >
                {row.sideLabel}
              </Text>
              <Text numberOfLines={1} style={[typeScale.labelSmall, {color: colors.onSurfaceVariant}]}>
                {row.accuracy}
              </Text>
            </View>
          </>
        );
        // Only a subject with a reference page is a button; vocabulary rows stay plain, so nothing
        // on the page promises a page that is not there.
        const target = row.target;
        return target != null && onOpen != null ? (
          <PressableScale
            key={row.key}
            accessibilityRole="button"
            accessibilityLabel={row.spoken}
            onPress={() => onOpen(target)}
            style={rowStyle}
          >
            {content}
          </PressableScale>
        ) : (
          <View key={row.key} accessible accessibilityLabel={row.spoken} style={rowStyle}>
            {content}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  plot: {
    height: PLOT_HEIGHT,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 2,
    borderBottomWidth: 1,
  },
  column: {flex: 1, minWidth: 0, justifyContent: "flex-end", alignItems: "stretch"},
  bar: {width: "100%", borderTopLeftRadius: 2, borderTopRightRadius: 2},
  stub: {width: "100%", height: ZERO_STUB},
  unknown: {width: "100%", height: UNKNOWN_HEIGHT, borderWidth: 1, borderRadius: 2},
  ticks: {flexDirection: "row", justifyContent: "space-between", marginTop: 6},
  leechRow: {flexDirection: "row", alignItems: "center", gap: spacing.m, paddingVertical: 8},
  glyphBox: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
  glyphDrawing: {width: 32, height: 32},
  leechBody: {flex: 1, minWidth: 0},
  leechSide: {alignItems: "flex-end", minWidth: 64},
});
