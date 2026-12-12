import React from "react";
import {type StyleProp, type ViewStyle} from "react-native";
import {Icon} from "./components";
import {deleteModelActionLabel} from "./delete-model-confirm";
import {PressableScale} from "./PressableScale";
import {BusySpinner} from "./review/review-ui";
import {useTheme} from "./theme";

/**
 * The shared delete control under a downloaded model's row on the Live captions and Text
 * recognition screens: a red trash glyph at a 48dp touch target. A spinner takes its place while
 * the model is being deleted. The size the delete frees stays in the spoken label, and the confirm
 * dialog repeats it.
 */
export function DeleteModelButton({
  bytes,
  deleting,
  disabled = false,
  onPress,
  style,
}: {
  bytes: number;
  deleting: boolean;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const {colors} = useTheme();
  const inactive = disabled || deleting;
  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={deleting ? "Deleting" : deleteModelActionLabel(bytes)}
      accessibilityState={{disabled: inactive, busy: deleting}}
      style={[
        {
          width: 48,
          height: 48,
          borderRadius: 24,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled && !deleting ? 0.5 : 1,
        },
        style,
      ]}
    >
      {deleting ? (
        <BusySpinner size={20} color={colors.error} />
      ) : (
        <Icon name="delete" size={24} color={colors.error} />
      )}
    </PressableScale>
  );
}
