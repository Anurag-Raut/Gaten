/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The header's three dots and the menu they open: a card of actions in the top trailing corner, over
 * the button that raised it. A tap outside it, or Back, closes it.
 */
import React, {useState} from "react";
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {Icon, IconButton} from "./components";
import {PressableScale} from "./PressableScale";
import type {IconName} from "./icons";
import {useTheme} from "./theme";
import {shape, spacing, typeScale} from "./tokens";

export interface OverflowMenuItem {
  icon: IconName;
  label: string;
  /** A second line, for an action its label does not fully explain. */
  detail?: string;
  /** Drawn in the error ink, for a press that deletes something. */
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export function OverflowMenu({
  items,
  accessibilityLabel,
}: {
  items: OverflowMenuItem[];
  accessibilityLabel: string;
}) {
  const {colors} = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.anchor}>
      <IconButton
        name="more_vert"
        accessibilityLabel={accessibilityLabel}
        onPress={() => setOpen(true)}
        color={colors.onSurface}
      />
      {open && (
        <Modal
          transparent
          statusBarTranslucent
          navigationBarTranslucent
          animationType="fade"
          onRequestClose={() => setOpen(false)}
          visible
        >
          <Pressable
            accessibilityLabel="Close menu"
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View
            style={[
              styles.menu,
              {
                top: insets.top + spacing.s,
                bottom: insets.bottom + spacing.s,
                right: insets.right + spacing.s,
              },
            ]}
            pointerEvents="box-none"
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              style={[
                styles.card,
                {backgroundColor: colors.surface, borderColor: colors.outlineVariant},
              ]}
              contentContainerStyle={styles.items}
            >
              {items.map((item) => {
                const ink = item.disabled
                  ? colors.onDisabled
                  : item.destructive
                    ? colors.error
                    : colors.onSurface;
                return (
                  <PressableScale
                    key={item.label}
                    accessibilityRole="menuitem"
                    accessibilityLabel={item.label}
                    accessibilityHint={item.detail}
                    accessibilityState={{disabled: item.disabled}}
                    disabled={item.disabled}
                    onPress={() => {
                      setOpen(false);
                      item.onPress();
                    }}
                    style={styles.item}
                  >
                    <Icon name={item.icon} size={22} color={ink} />
                    <View style={styles.words}>
                      <Text style={[typeScale.bodyMedium, {color: ink}]}>{item.label}</Text>
                      {item.detail != null && (
                        <Text
                          style={[
                            typeScale.bodySmall,
                            {color: item.disabled ? colors.onDisabled : colors.onSurfaceVariant},
                          ]}
                        >
                          {item.detail}
                        </Text>
                      )}
                    </View>
                  </PressableScale>
                );
              })}
            </ScrollView>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The glyph's own box is wider than its dots, so it is pulled out to sit at the bar's edge.
  anchor: {marginStart: spacing.xs, marginEnd: -spacing.m},
  menu: {position: "absolute", alignItems: "flex-end", justifyContent: "flex-start"},
  card: {
    flexGrow: 0,
    minWidth: 224,
    maxWidth: 300,
    borderRadius: shape.small,
    borderWidth: 1,
    elevation: 8,
  },
  items: {paddingVertical: spacing.s},
  item: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.m,
    paddingHorizontal: spacing.l,
    paddingVertical: spacing.s,
  },
  words: {flexShrink: 1},
});
