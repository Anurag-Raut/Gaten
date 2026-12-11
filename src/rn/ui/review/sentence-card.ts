import type {AnkiCardResult, AnkiPreferencesResult} from "../../native/GatenAnki";

export interface SentenceSegment {
  text: string;
  target: boolean;
}

export interface SentenceCard {
  segments: SentenceSegment[];
  image: string | null;
  expression: string;
  reading: string;
  meaning: string;
}

export interface SentenceRun {
  text: string;
  kanji: boolean;
}

export const GATEN_SIX_FIELDS = [
  "Expression",
  "Reading",
  "Meaning",
  "Sentence",
  "Image",
  "SentenceFront",
] as const;

const GATEN_LEGACY_THREE = ["Expression", "Reading", "Meaning"] as const;
const GATEN_LEGACY_FOUR = ["Expression", "Reading", "Meaning", "Sentence"] as const;
const HAN_CODE_POINT = /\p{Script=Han}/u;

export function sameFieldNames(
  actual: readonly string[],
  expected: readonly string[]
): boolean {
  return actual.length === expected.length && actual.every((name, index) => name === expected[index]);
}

export function isGatenSixFieldSchema(fieldNames: readonly string[]): boolean {
  return sameFieldNames(fieldNames, GATEN_SIX_FIELDS);
}

export function isGatenLegacySchema(fieldNames: readonly string[]): boolean {
  return (
    sameFieldNames(fieldNames, GATEN_LEGACY_THREE) ||
    sameFieldNames(fieldNames, GATEN_LEGACY_FOUR)
  );
}

export function hasUnsupportedFieldMarkup(value: string, allowGatenMeaning = false): boolean {
  const markup = allowGatenMeaning
    ? value.replace(/<\/?(?:br|small)\s*\/?>/gi, "")
    : value;
  return /<[^>]*>|\[(?:sound|anki:play):|\{\{c\d+::/i.test(markup);
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:nbsp|amp|lt|gt|quot|#39|apos|#x[\da-f]+|#\d+);/gi,
    (entity) => {
      const lower = entity.toLowerCase();
      switch (lower) {
        case "&nbsp;":
          return " ";
        case "&amp;":
          return "&";
        case "&lt;":
          return "<";
        case "&gt;":
          return ">";
        case "&quot;":
          return '"';
        case "&#39;":
        case "&apos;":
          return "'";
        default: {
          const code = lower.startsWith("&#x")
            ? Number.parseInt(lower.slice(3, -1), 16)
            : Number.parseInt(lower.slice(2, -1), 10);
          if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
            try {
              return String.fromCodePoint(code);
            } catch {
              return entity;
            }
          }
          return entity;
        }
      }
    }
  );
}

export function parseSentenceSegments(raw: string): SentenceSegment[] | null {
  const cleaned = raw
    .replace(/\[(?:sound|anki:play):[^\]]*\]/gi, "")
    .replace(/GRAYLINE_MARKER/g, " ");

  if (/\[(?:sound|anki:play):|\{\{c\d+::/i.test(cleaned)) return null;

  const withoutAllowed = cleaned.replace(/<\/?b\s*>|<br\s*\/?\s*>/gi, "");
  if (/<[^>]*>/.test(withoutAllowed)) return null;

  const segments: SentenceSegment[] = [];
  const tagPattern = /<(\/)?b\s*>|<br\s*\/?\s*>/gi;
  let lastIndex = 0;
  let boldDepth = 0;

  const pushText = (text: string, target: boolean) => {
    if (text.length === 0) return;
    const previous = segments[segments.length - 1];
    if (previous != null && previous.target === target) {
      previous.text += text;
    } else {
      segments.push({text, target});
    }
  };

  for (const match of cleaned.matchAll(tagPattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      pushText(decodeHtmlEntities(cleaned.slice(lastIndex, index)), boldDepth > 0);
    }
    const token = match[0].toLowerCase();
    if (token.startsWith("<br")) {
      pushText("\n", boldDepth > 0);
    } else if (match[1] === "/") {
      if (boldDepth === 0) return null;
      boldDepth -= 1;
    } else {
      boldDepth += 1;
    }
    lastIndex = index + match[0].length;
  }

  if (boldDepth !== 0) return null;
  if (lastIndex < cleaned.length) {
    pushText(decodeHtmlEntities(cleaned.slice(lastIndex)), false);
  }

  while (segments.length > 0) {
    const first = segments[0];
    first.text = first.text.replace(/^\s+/, "");
    if (first.text.length > 0) break;
    segments.shift();
  }
  while (segments.length > 0) {
    const last = segments[segments.length - 1];
    last.text = last.text.replace(/\s+$/, "");
    if (last.text.length > 0) break;
    segments.pop();
  }

  return segments.length > 0 ? segments : null;
}

export function parseImageFilename(
  raw: string
): {ok: true; filename: string | null} | {ok: false} {
  const trimmed = raw.trim();
  if (trimmed === "") return {ok: true, filename: null};

  const match =
    /^<img(?:\s+[^>]*?)?\s+src\s*=\s*(?:"([^"]+)"|'([^']+)')(?:\s+[^>]*)?\s*\/?>$/i.exec(
      trimmed
    );
  if (match == null) return {ok: false};

  const filename = decodeHtmlEntities((match[1] ?? match[2] ?? "").trim());
  if (
    filename === "" ||
    filename === "." ||
    filename === ".." ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("<") ||
    filename.includes(">") ||
    /^[a-z][a-z0-9+.-]*:/i.test(filename)
  ) {
    return {ok: false};
  }
  return {ok: true, filename};
}

export function sentenceCardFor(
  card: Pick<AnkiCardResult, "fieldNames" | "fields">,
  preferences: Pick<AnkiPreferencesResult, "modelId"> | null
): SentenceCard | null {
  if (preferences?.modelId != null) return null;
  if (card.fieldNames.length !== card.fields.length) return null;
  if (!isGatenSixFieldSchema(card.fieldNames)) return null;

  const [expression, reading, meaning, sentence, image, sentenceFront] = card.fields;
  if (sentenceFront.trim() === "" || sentence.trim() === "" || expression.trim() === "") {
    return null;
  }

  if (
    hasUnsupportedFieldMarkup(expression) ||
    hasUnsupportedFieldMarkup(reading) ||
    hasUnsupportedFieldMarkup(meaning, true)
  ) {
    return null;
  }

  const segments = parseSentenceSegments(sentence);
  if (segments == null) return null;

  const parsedImage = parseImageFilename(image);
  if (!parsedImage.ok) return null;

  return {
    segments,
    image: parsedImage.filename,
    expression,
    reading,
    meaning,
  };
}

export function kanjiSourceFor(
  card: Pick<AnkiCardResult, "fieldNames" | "fields">,
  preferences: Pick<AnkiPreferencesResult, "modelId"> | null,
  answerFields: {expression: string} | null
): string {
  if (answerFields != null) return answerFields.expression;
  if (
    preferences?.modelId == null &&
    card.fieldNames.length === card.fields.length &&
    (isGatenSixFieldSchema(card.fieldNames) || isGatenLegacySchema(card.fieldNames))
  ) {
    const expression = card.fields[0] ?? "";
    return expression
      .replace(/\[(?:sound|anki:play):[^\]]*\]/gi, "")
      .replace(/<[^>]*>/g, "");
  }
  return card.fields.join("\n");
}

export function sentenceTypographyHtml(segments: readonly SentenceSegment[]): string {
  const body = segments
    .map((segment) =>
      segment.text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br>")
    )
    .join("");
  return `<div class="sentence">${body}</div>`;
}

export function splitKanjiRuns(text: string): SentenceRun[] {
  const runs: SentenceRun[] = [];
  let plain = "";
  for (const ch of text) {
    if (HAN_CODE_POINT.test(ch)) {
      if (plain.length > 0) {
        runs.push({text: plain, kanji: false});
        plain = "";
      }
      runs.push({text: ch, kanji: true});
    } else {
      plain += ch;
    }
  }
  if (plain.length > 0) {
    runs.push({text: plain, kanji: false});
  }
  return runs;
}
