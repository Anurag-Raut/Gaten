/**
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Which reference a kanji page shows: WaniKani's online subjects, or Remembering the Kanji's
 * bundled offline dataset, plus optional Gemini API setup for generating mnemonics when a kanji is
 * missing from the chosen reference.
 */
import React, {useCallback, useEffect, useRef, useState} from "react";
import {AppState, Text, View} from "react-native";
import {useIsFocused} from "@react-navigation/native";
import * as GatenCaptions from "../../native/GatenCaptions";
import * as GatenKanji from "../../native/GatenKanji";
import * as GatenPlatform from "../../native/GatenPlatform";
import {Button} from "../components";
import {GeminiApiKeyDialog} from "../GeminiApiKeyDialog";
import {
  reloadKanjiReferenceSource,
  setKanjiReferenceSource,
  useKanjiReferenceSource,
} from "../kanjiReference";
import type {KanjiReferenceSource} from "../kanjiReference";
import {RowOptionsMenu} from "../ModelOptionsMenu";
import {PressableScale} from "../PressableScale";
import {useTheme} from "../theme";
import {spacing, typeScale} from "../tokens";
import {SettingsGroup, SettingsPageScaffold} from "./settings-components";

const OPTIONS: {source: KanjiReferenceSource; title: string; summary: string}[] = [
  {
    source: "wanikani",
    title: "WaniKani",
    summary: "Your WaniKani account's kanji pages and radicals · needs a connected account",
  },
  {
    source: "rtk",
    title: "Remembering the Kanji",
    summary: "Keywords, Heisig stories and Koohii mnemonics · bundled, works offline",
  },
];

const GEMINI_KANJI_PRIVACY_NOTE =
  "The kanji and its readings are sent to Google using your API key to generate a mnemonic. This key is shared with Live captions.";

export function KanjiReferenceSettingsScreen({onClose}: {onClose: () => void}) {
  const {colors} = useTheme();
  const isFocused = useIsFocused();
  const source = useKanjiReferenceSource();
  const mounted = useRef(true);

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const [addingGeminiKey, setAddingGeminiKey] = useState(false);
  const [savingGeminiKey, setSavingGeminiKey] = useState(false);
  const [removingGeminiKey, setRemovingGeminiKey] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [geminiKeyError, setGeminiKeyError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshGeminiStatus = useCallback(() => {
    void GatenKanji.getGeminiMnemonicStatus()
      .then((status) => {
        if (!mounted.current) return;
        setHasGeminiKey(status.hasGeminiKey);
        setCachedCount(status.cachedCount);
      })
      .catch(() => {});
  }, []);

  // The choice is read on arrival, connection included: a device that never chose may have
  // connected or disconnected WaniKani since the last read. Until it answers, nothing is selected.
  useEffect(() => {
    if (!isFocused) return;
    let cancelled = false;
    void reloadKanjiReferenceSource().then(() => {
      if (!cancelled) setReady(true);
    });
    refreshGeminiStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshGeminiStatus();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [isFocused, refreshGeminiStatus]);

  const select = (next: KanjiReferenceSource) => {
    if (next === source || busy) return;
    setBusy(true);
    setFailed(false);
    void setKanjiReferenceSource(next)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };

  const openGeminiKeyDialog = () => {
    setGeminiKeyError(null);
    setAddingGeminiKey(true);
  };

  const handleSaveGeminiKey = (apiKey: string) => {
    if (!mounted.current || savingGeminiKey) return;
    setSavingGeminiKey(true);
    setGeminiKeyError(null);
    void GatenCaptions.setGeminiApiKey(apiKey)
      .then(() => {
        if (!mounted.current) return;
        setHasGeminiKey(true);
        setAddingGeminiKey(false);
        setGeminiKeyError(null);
        refreshGeminiStatus();
      })
      .catch((error: unknown) => {
        if (!mounted.current) return;
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not save the Gemini API key.";
        setGeminiKeyError(message);
      })
      .finally(() => {
        if (mounted.current) setSavingGeminiKey(false);
      });
  };

  const handleRemoveGeminiKey = () => {
    if (!mounted.current || removingGeminiKey) return;
    setRemovingGeminiKey(true);
    void GatenCaptions.clearGeminiApiKey()
      .then(() => {
        if (!mounted.current) return;
        setHasGeminiKey(false);
        refreshGeminiStatus();
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not remove the Gemini API key.";
        void GatenPlatform.toast(message);
        refreshGeminiStatus();
      })
      .finally(() => {
        if (mounted.current) setRemovingGeminiKey(false);
      });
  };

  const handleClearCache = () => {
    if (!mounted.current || clearingCache) return;
    setClearingCache(true);
    void GatenKanji.clearCachedMnemonics()
      .then((status) => {
        if (!mounted.current) return;
        setHasGeminiKey(status.hasGeminiKey);
        setCachedCount(status.cachedCount);
      })
      .catch(() => {
        void GatenPlatform.toast("Could not clear saved mnemonics.");
      })
      .finally(() => {
        if (mounted.current) setClearingCache(false);
      });
  };

  return (
    <>
      <SettingsPageScaffold
        title="Kanji reference"
        onClose={onClose}
        help={[
          "This chooses which reference a kanji page shows: WaniKani's online kanji pages, or Remembering the Kanji's bundled keywords, stories and community mnemonics.",
          "When the chosen reference has no mnemonic for a kanji, Gaten offers the other reference in one tap, along with an offline component breakdown from KanjiVG and KANJIDIC2.",
          "You can also add your own Gemini API key to generate WaniKani-style mnemonics on demand for missing kanji. Generated mnemonics are saved on this device for offline reading.",
          "Changing the reference does not connect or disconnect WaniKani, and it does not affect WaniKani reviews, lessons or analytics.",
        ]}
      >
        <View accessibilityRole="radiogroup" accessibilityLabel="Kanji reference">
          <SettingsGroup title="Kanji reference" style={{marginTop: spacing.s}}>
            {OPTIONS.map((option) => {
              const selected = source === option.source;
              const disabled = !ready || busy;
              return (
                <PressableScale
                  key={option.source}
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.title}. ${option.summary}`}
                  accessibilityState={{checked: selected, disabled}}
                  disabled={disabled}
                  onPress={() => select(option.source)}
                  style={{
                    minHeight: 60,
                    paddingVertical: spacing.m,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: spacing.m,
                  }}
                >
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>
                      {option.title}
                    </Text>
                    <Text
                      style={[
                        typeScale.bodySmall,
                        {color: colors.onSurfaceVariant, marginTop: spacing.xs},
                      ]}
                    >
                      {option.summary}
                    </Text>
                  </View>
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      borderWidth: 2,
                      borderColor: disabled
                        ? colors.disabled
                        : selected
                          ? colors.accent
                          : colors.iconSecondary,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {selected && (
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 5,
                          backgroundColor: colors.accent,
                        }}
                      />
                    )}
                  </View>
                </PressableScale>
              );
            })}
          </SettingsGroup>
        </View>
        <Text
          style={[
            typeScale.bodySmall,
            {color: colors.onSurfaceVariant, marginTop: spacing.l},
          ]}
        >
          Only what a kanji page shows changes. Your WaniKani connection, reviews, lessons and
          analytics stay exactly as they are.
        </Text>
        {failed && (
          <Text style={[typeScale.bodySmall, {color: colors.error, marginTop: spacing.s}]}>
            The choice could not be saved. Try again.
          </Text>
        )}

        <SettingsGroup title="Missing kanji" style={{marginTop: spacing.xl}}>
          <View
            style={{
              minHeight: 60,
              paddingVertical: spacing.m,
              flexDirection: "row",
              alignItems: "center",
              gap: spacing.m,
            }}
          >
            {hasGeminiKey ? (
              <View style={{flex: 1, minWidth: 0}}>
                <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>
                  Gemini mnemonics
                </Text>
                <Text
                  style={[
                    typeScale.bodySmall,
                    {color: colors.onSurfaceVariant, marginTop: spacing.xs},
                  ]}
                >
                  Key saved · Generates WaniKani-style mnemonics on demand
                </Text>
              </View>
            ) : (
              <PressableScale
                disabled={removingGeminiKey}
                onPress={openGeminiKeyDialog}
                accessibilityRole="button"
                accessibilityLabel="Gemini mnemonics. Generate WaniKani-style mnemonics for missing kanji using your Gemini API key."
                style={{flex: 1, minWidth: 0}}
              >
                <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>
                  Gemini mnemonics
                </Text>
                <Text
                  style={[
                    typeScale.bodySmall,
                    {color: colors.onSurfaceVariant, marginTop: spacing.xs},
                  ]}
                >
                  Generate WaniKani-style mnemonics for missing kanji · Uses your Gemini API key
                </Text>
              </PressableScale>
            )}
            {hasGeminiKey ? (
              <RowOptionsMenu
                accessibilityLabel="Gemini API key options"
                busy={removingGeminiKey}
                busyLabel="Removing key"
                items={[
                  {
                    icon: "key",
                    label: "Change key",
                    onPress: openGeminiKeyDialog,
                  },
                  {
                    icon: "delete",
                    label: "Remove key",
                    destructive: true,
                    onPress: handleRemoveGeminiKey,
                  },
                ]}
              />
            ) : (
              <Button
                variant="text"
                label="Add key"
                disabled={removingGeminiKey}
                onPress={openGeminiKeyDialog}
                style={{marginEnd: -spacing.m}}
              />
            )}
          </View>
          {cachedCount > 0 && (
            <View
              style={{
                minHeight: 60,
                paddingVertical: spacing.m,
                flexDirection: "row",
                alignItems: "center",
                gap: spacing.m,
              }}
            >
              <View style={{flex: 1, minWidth: 0}}>
                <Text style={[typeScale.titleMedium, {color: colors.onSurface}]}>
                  Saved mnemonics
                </Text>
                <Text
                  style={[
                    typeScale.bodySmall,
                    {color: colors.onSurfaceVariant, marginTop: spacing.xs},
                  ]}
                >
                  {cachedCount === 1
                    ? "1 generated kanji saved offline on this device"
                    : `${cachedCount} generated kanji saved offline on this device`}
                </Text>
              </View>
              <Button
                variant="text"
                label="Clear"
                disabled={clearingCache}
                onPress={handleClearCache}
                style={{marginEnd: -spacing.m}}
              />
            </View>
          )}
        </SettingsGroup>
        <Text
          style={[
            typeScale.bodySmall,
            {color: colors.onSurfaceVariant, marginTop: spacing.l},
          ]}
        >
          Component breakdowns from KanjiVG and KANJIDIC2 are bundled offline. Gemini mnemonics
          share the same API key as Live captions.
        </Text>
      </SettingsPageScaffold>

      {addingGeminiKey && (
        <GeminiApiKeyDialog
          saving={savingGeminiKey}
          error={geminiKeyError}
          privacyNote={GEMINI_KANJI_PRIVACY_NOTE}
          onClearError={() => setGeminiKeyError(null)}
          onCancel={() => {
            setAddingGeminiKey(false);
            setGeminiKeyError(null);
          }}
          onSave={handleSaveGeminiKey}
        />
      )}
    </>
  );
}
