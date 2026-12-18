import type { EventMedia } from '@ww/shared';

export interface WordBoundary {
  offsetMs: number;
  durationMs: number;
  text: string;
}

export function cleanText(text: string): string {
  let cleaned = text
    .replace(/!\[([^\]]*)\]\([^\n)]*\)/gu, '')
    .replace(/\[([^\]]+)\]\([^\n)]*\)/gu, '$1')
    .replace(/^\s*(?:#{1,6}\s+|[-+*]\s+|>\s*|\d+[.)]\s+)/gmu, '')
    .replace(/[0-9#*]\uFE0F?\u20E3/gu, '')
    .replace(/\p{Regional_Indicator}|\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\u200D\uFE0F\u{E0020}-\u{E007F}]/gu, '');
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/\([^()]*\)|（[^（）]*）|【[^【】]*】|\[[^\[\]]*\]/gu, '');
  } while (cleaned !== previous);
  return cleaned.replace(/[*_`~|]/gu, '').replace(/\s+/gu, ' ').trim();
}

function splitAfter(text: string, delimiters: RegExp): string[] {
  return text.match(delimiters) ?? [text];
}

export function splitCaptions(text: string): string[] {
  return splitAfter(text, /[^。！？!?；…]+[。！？!?；…]*|[。！？!?；…]+/gu).flatMap((sentence) =>
    Array.from(sentence.trim()).length > 22
      ? splitAfter(sentence, /[^，、,]+[，、,]*|[，、,]+/gu)
      : [sentence],
  );
}

function comparable(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
}

export function makeCaptions(text: string, words: WordBoundary[], durationMs: number): NonNullable<EventMedia['captions']> {
  const parts = splitCaptions(text).filter(Boolean);
  const boundaries: WordBoundary[] = [];
  const normalized = words.map((word) => {
    const label = comparable(word.text);
    for (const _ of label) boundaries.push(word);
    return label;
  }).join('');
  const match = normalized.length > 0 && normalized === comparable(text);
  const measured = match ? parts.map((part) => Array.from(comparable(part)).length) : parts.map((part) => Array.from(part).length);
  const total = measured.reduce((sum, count) => sum + count, 0);
  let used = 0;
  let end = 0;
  return parts.map((part, index) => {
    const count = measured[index];
    const first = match && count ? boundaries[used] : undefined;
    const last = match && count ? boundaries[used + count - 1] : undefined;
    used += count;
    const startMs = Math.max(end, Math.min(durationMs, first?.offsetMs ?? end));
    const target = last ? last.offsetMs + last.durationMs : match ? startMs : durationMs * used / total;
    end = Math.max(startMs, Math.min(durationMs, target));
    return { text: part, startMs, endMs: end };
  });
}
