import React from "react";
import {StyleSheet, View} from "react-native";
import {deleteModelDownloadLabel} from "./delete-model-confirm";
import {OverflowMenu} from "./OverflowMenu";
import {BusySpinner} from "./review/review-ui";
import {useTheme} from "./theme";
import {spacing} from "./tokens";

export function ModelOptionsMenu({
  bytes,
  deleting,
  disabled = false,
  onDelete,
}: {
  bytes: number;
  deleting: boolean;
  disabled?: boolean;
  onDelete: () => void;
}) {
  const {colors} = useTheme();
  if (deleting) {
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Deleting"
        accessibilityState={{busy: true}}
        style={styles.slot}
      >
        <BusySpinner size={20} color={colors.error} />
      </View>
    );
  }
  return (
    <OverflowMenu
      anchored
      accessibilityLabel="Enhanced model options"
      disabled={disabled}
      color={colors.iconSecondary}
      style={styles.slot}
      items={[
        {
          icon: "delete",
          label: deleteModelDownloadLabel(bytes),
          destructive: true,
          disabled,
          onPress: onDelete,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  slot: {
    width: 48,
    height: 48,
    marginEnd: -spacing.m,
    alignItems: "center",
    justifyContent: "center",
  },
});
