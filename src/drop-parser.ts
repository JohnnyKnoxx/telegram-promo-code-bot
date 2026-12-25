import type { DropPlatform } from "./source-channels.js";

export type DropDetails = {
  code: string;
  value?: string;
  wager?: string;
  loss?: string;
  claims?: string;
  requirement?: string;
  claimLimit?: string;
};

// Normalize lookalike characters only in Shuffle field labels, never in codes.
function normalizeLabel(label: string): string {
  const substitutions: Record<string, string> = {
    "с": "c", "о": "o", "е": "e", "а": "a", "р": "p", "і": "i", "у": "y",
    "ѕ": "s", "һ": "h", "м": "m", "т": "t", "к": "k", "в": "b", "н": "h"
  };
  return [...label.normalize("NFKC").toLowerCase()]
    .map(char => substitutions[char] ?? char).join("");
}

export function parseDrop(text: string, platform: DropPlatform): DropDetails | undefined {
  if (platform === "THRILL") {
    const code = text.match(/code\s*:\s*([A-Za-z0-9][A-Za-z0-9_-]{3,31})/i)?.[1];
    if (!code) return;
    return {
      code,
      value: text.match(/value\s*:\s*([$€£]?\s?[\d,.]+)/i)?.[1]?.replace(/\s+/g, ""),
      wager: text.match(/(?:7[- ]day\s+)?wager\s*:\s*([$€£]?\s?[\d,.]+)/i)?.[1]?.replace(/\s+/g, ""),
      loss: text.match(/(?:7[- ]day\s+)?loss\s*:\s*([$€£]?\s?[\d,.]+)/i)?.[1]?.replace(/\s+/g, ""),
      claims: text.match(/claims\s*:\s*([\d,.]+)/i)?.[1]
    };
  }

  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:：]+)[:：]\s*(.*?)\s*$/);
    if (match) fields.set(normalizeLabel(match[1].trim()), match[2]);
  }
  const code = fields.get("code")?.match(/^(?:`([A-Za-z0-9][A-Za-z0-9_-]{3,31})`|([A-Za-z0-9][A-Za-z0-9_-]{3,31}))$/);
  if (!code) return;
  const money = (field: string) => fields.get(field)?.match(/^([$€£]?\s?[\d,.]+)/)?.[1]?.replace(/\s+/g, "");
  return {
    code: code[1] ?? code[2],
    value: money("value"),
    requirement: money("requirement") ?? money("requirements"),
    claimLimit: fields.get("claim limit")?.match(/^([\d,.]+)(?:\s+users)?$/i)?.[1]
  };
}
