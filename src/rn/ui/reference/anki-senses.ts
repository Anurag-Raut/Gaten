import { splitSense } from "../search/meaningList";

const OPENERS = "([（";
const CLOSERS = ")]）";

export function splitAnkiSenses(text: string): string[] {
  const senses: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    let depth = 0;
    let start = 0;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (OPENERS.includes(character)) {
        depth += 1;
      } else if (CLOSERS.includes(character)) {
        depth = Math.max(0, depth - 1);
      } else if (depth === 0 && character === ";" && line[index + 1] === " ") {
        const part = line.slice(start, index).trim();
        if (part.length > 0) {
          senses.push(part);
        }
        start = index + 2;
      }
    }
    const tail = line.slice(start).trim();
    if (tail.length > 0) {
      senses.push(tail);
    }
  }
  return senses;
}

export function capitaliseGloss(gloss: string): string {
  return gloss.length > 0 ? `${gloss[0].toUpperCase()}${gloss.slice(1)}` : gloss;
}

export function splitAnkiMeanings(text: string): string[] {
  const seen = new Set<string>();
  const meanings: string[] = [];
  for (const sense of splitAnkiSenses(text)) {
    for (const part of splitSense(sense)) {
      const trimmed = part.trim();
      if (trimmed.length === 0) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      meanings.push(capitaliseGloss(trimmed));
    }
  }
  return meanings;
}
