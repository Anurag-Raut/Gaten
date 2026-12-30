/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The piece of the Analytics page that reads the account's own queue: the hourly forecast. It draws
 * 25 shallow-3D bars in one SVG using the reader's theme accent — current hour highlighted, real
 * zeros as flat floor tiles, and unread hours as hollow outlines — driven by one GPU-only entrance.
 */
import React, {useMemo} from "react";
import {StyleSheet, Text, View} from "react-native";
import Svg, {G, Line, Path} from "react-native-svg";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import {useTheme} from "../theme";
import {typeScale} from "../tokens";
import {isoBlockPaths, isoFloorPath, isometricPalette} from "./isometric";
import {forecastShare, type Forecast} from "./model";

/** The accent strengths a column is drawn at, from the quietest hour to the busiest. */
const FORECAST_INTENSITY = [0.2, 0.42, 0.67, 1] as const;

const VB_W = 360;
const VB_H = 114;
const DX = 4.2;
const DY = 4.8;
const BASE_Y = 109;
const MAX_H = 92;
const MIN_H = 5;
const UNKNOWN_H = 8;
const GAP = 2.6;

/** Which of the four strengths a column is: its share of the busiest hour, in quarters. */
export function forecastStrength(share: number): number {
  if (share > 0.75) return FORECAST_INTENSITY[3];
  if (share > 0.5) return FORECAST_INTENSITY[2];
  if (share > 0.25) return FORECAST_INTENSITY[1];
  return FORECAST_INTENSITY[0];
}

/**
 * The next 24 hours as 25 shallow-3D columns, the current hour first. Heights are against the
 * busiest known hour, and an hour the snapshot does not cover is an outlined box.
 */
export function ForecastChart({
  forecast,
  entrance,
}: {
  forecast: Forecast;
  entrance: SharedValue<number>;
}): React.JSX.Element {
  const {colors, dark} = useTheme();
  const plotHeight = useSharedValue(0);
  const peak = forecast.peak?.count ?? 0;
  const ticks = forecast.hours.filter((_, index) => index % 6 === 0);
  const known = forecast.hours.filter((hour) => hour.count != null).length;

  const palette = useMemo(
    () => isometricPalette(colors.accent, colors.background, dark),
    [colors.accent, colors.background, dark]
  );

  const count = Math.max(1, forecast.hours.length);
  const cw = (VB_W - DX - 2) / count;
  const barW = Math.max(4, cw - GAP);

  const entranceStyle = useAnimatedStyle(() => {
    const e = entrance.value;
    const scaleY = 0.04 + 0.96 * e;
    const lift = plotHeight.value * (1 - scaleY) * 0.5;
    return {
      opacity: Math.min(1, e * 1.4),
      transform: [{translateY: lift}, {scaleY}],
    };
  });

  const spoken =
    `Reviews due now and over the next 24 hours: ${forecast.total}${forecast.partial ? " or more" : ""}.` +
    (forecast.hours[0]?.count != null ? ` ${forecast.hours[0].count} available now.` : "") +
    (forecast.peak != null ? ` Busiest hour ${forecast.peak.clock}, ${forecast.peak.count} reviews.` : "") +
    (forecast.partial ? ` ${forecast.hours.length - known} hours are not in the last read.` : "");

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken}>
      <View
        style={styles.plotWrap}
        onLayout={(event) => {
          plotHeight.value = event.nativeEvent.layout.height;
        }}
      >
        <Animated.View style={[styles.plotSvg, entranceStyle]}>
          <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`}>
            <Line
              x1={0}
              y1={BASE_Y + 2}
              x2={VB_W}
              y2={BASE_Y + 2}
              stroke={colors.outlineVariant}
              strokeWidth={1}
            />
            <G>
              {forecast.hours.map((hour, index) => {
                const L = 1 + index * cw;
                const share = forecastShare(hour, peak);
                if (share == null) {
                  const box = isoBlockPaths(L, BASE_Y, barW, UNKNOWN_H, DX, DY);
                  return (
                    <Path
                      key={hour.at}
                      d={box.outline}
                      fill="none"
                      stroke={colors.outlineVariant}
                      strokeWidth={1}
                      strokeLinejoin="round"
                    />
                  );
                }
                if (hour.count === 0) {
                  return (
                    <Path
                      key={hour.at}
                      d={isoFloorPath(L, BASE_Y, barW, DX, DY)}
                      fill={palette.floor}
                    />
                  );
                }
                const h = Math.max(MIN_H, MIN_H + (MAX_H - MIN_H) * share);
                const paths = isoBlockPaths(L, BASE_Y, barW, h, DX, DY);
                const shade = palette.tone(hour.current ? 1 : 0.2 + 0.38 * forecastStrength(share));
                return (
                  <G key={hour.at}>
                    <Path d={paths.side} fill={shade.side} />
                    <Path d={paths.top} fill={shade.top} />
                    <Path d={paths.front} fill={shade.front} />
                  </G>
                );
              })}
            </G>
          </Svg>
        </Animated.View>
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

const styles = StyleSheet.create({
  plotWrap: {
    width: "100%",
    aspectRatio: VB_W / VB_H,
  },
  plotSvg: {
    width: "100%",
    height: "100%",
  },
  ticks: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
});
