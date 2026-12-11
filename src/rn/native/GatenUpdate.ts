/**
 * The in-app update bridge: which banner Play's answer calls for, and the reader's response to it.
 * The rules live in `update/UpdateDecider.kt`.
 */
import {DeviceEventEmitter, NativeModules, type EmitterSubscription} from "react-native";

export type UpdatePrompt = "available" | "ready" | "restarting" | "restart_failed";

interface GatenUpdateNative {
  getPrompt(): Promise<UpdatePrompt | null>;
  accept(): void;
  dismiss(): void;
}

const GatenUpdate = NativeModules.GatenUpdate as GatenUpdateNative;

export function getPrompt(): Promise<UpdatePrompt | null> {
  return GatenUpdate.getPrompt();
}

export function accept(): void {
  GatenUpdate.accept();
}

export function dismiss(): void {
  GatenUpdate.dismiss();
}

export function onPromptChanged(listener: () => void): EmitterSubscription {
  return DeviceEventEmitter.addListener("gaten.updatePromptChanged", listener);
}
