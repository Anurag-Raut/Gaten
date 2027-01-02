/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Offline kanji breakdowns (KanjiVG + KANJIDIC2) and on-demand Gemini-generated mnemonics.
 */
import {NativeModules} from "react-native";

export interface KanjiComponent {
  glyph: string;
  name: string;
}

export interface KanjiInfo {
  character: string;
  meanings: string[];
  onyomi: string[];
  kunyomi: string[];
  components: KanjiComponent[];
}

export type KanjiInfoLookupResult =
  | {status: "available"; info: KanjiInfo}
  | {status: "notAvailable"};

export interface GeneratedKanjiMnemonic {
  character: string;
  primaryMeaning: string;
  meanings: string[];
  meaningMnemonic: string;
  primaryReading: string;
  readingType: "onyomi" | "kunyomi" | "";
  onyomi: string[];
  kunyomi: string[];
  readingMnemonic: string;
  components: KanjiComponent[];
  model: string;
  generatedAtMs: number;
}

export type CachedMnemonicResult =
  | {status: "available"; mnemonic: GeneratedKanjiMnemonic}
  | {status: "notCached"};

export type GenerateMnemonicResult =
  | {status: "available"; mnemonic: GeneratedKanjiMnemonic}
  | {status: "needsKey"}
  | {status: "invalidKey"};

export interface GeminiMnemonicStatus {
  hasGeminiKey: boolean;
  cachedCount: number;
}

interface GatenKanjiNative {
  lookupInfo(character: string): Promise<KanjiInfoLookupResult>;
  getCachedMnemonic(character: string): Promise<CachedMnemonicResult>;
  generateMnemonic(character: string, refresh: boolean): Promise<GenerateMnemonicResult>;
  getGeminiMnemonicStatus(): Promise<GeminiMnemonicStatus>;
  clearCachedMnemonics(): Promise<GeminiMnemonicStatus>;
}

const GatenKanji = NativeModules.GatenKanji as GatenKanjiNative | undefined;

export function lookupInfo(character: string): Promise<KanjiInfoLookupResult> {
  if (GatenKanji == null) return Promise.resolve({status: "notAvailable"});
  return GatenKanji.lookupInfo(character);
}

export function getCachedMnemonic(character: string): Promise<CachedMnemonicResult> {
  if (GatenKanji == null) return Promise.resolve({status: "notCached"});
  return GatenKanji.getCachedMnemonic(character);
}

export function generateMnemonic(
  character: string,
  refresh = false,
): Promise<GenerateMnemonicResult> {
  if (GatenKanji == null) {
    return Promise.reject(new Error("Gemini mnemonic bridge is not available."));
  }
  return GatenKanji.generateMnemonic(character, refresh);
}

export function getGeminiMnemonicStatus(): Promise<GeminiMnemonicStatus> {
  if (GatenKanji == null) return Promise.resolve({hasGeminiKey: false, cachedCount: 0});
  return GatenKanji.getGeminiMnemonicStatus();
}

export function clearCachedMnemonics(): Promise<GeminiMnemonicStatus> {
  if (GatenKanji == null) return Promise.resolve({hasGeminiKey: false, cachedCount: 0});
  return GatenKanji.clearCachedMnemonics();
}
