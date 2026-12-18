import { BOARDS, type EventMedia, type ExportFormat, type Highlight, type ReplayFile, type Timebase,
  type TimelineSpan } from '@ww/shared';
import { detectHighlights, highlightsFor } from './highlights';
import { buildTimeline, type DirectorView } from './timeline';

interface ExportInput {
  replay: ReplayFile;
  timebase: Timebase;
  view: DirectorView;
}

interface TimedText {
  startMs: number;
  endMs: number;
  text: string;
}

export class ExportError extends Error {
  override name = 'ExportError';
}

export function timedHighlights(highlights: readonly Highlight[], timeline: readonly TimelineSpan[]) {
  const events = timeline.filter((span) => span.commentaryId === undefined);
  const bySeq = new Map(events.map((span) => [span.seq, span]));
  return highlights.flatMap((highlight) => {
    const start = bySeq.get(highlight.startSeq);
    const end = bySeq.get(highlight.endSeq);
    if (start && end) return [{ highlight, startMs: start.startMs, endMs: Math.max(start.startMs, end.endMs) }];
    const visible = events.filter(({ seq }) => seq >= highlight.startSeq && seq <= highlight.endSeq);
    if (!visible.length) return [];
    const startMs = visible.reduce((earliest, span) => Math.min(earliest, span.startMs), Infinity);
    const endMs = visible.reduce((latest, span) => Math.max(latest, span.endMs), startMs);
    return [{ highlight, startMs, endMs }];
  }).sort((a, b) => a.startMs - b.startMs);
}

type TimedHighlight = ReturnType<typeof timedHighlights>[number];
const pad = (value: number, width = 2) => String(value).padStart(width, '0');

export function formatTime(ms: number, decimal?: '.' | ','): string {
  const time = Math.max(0, decimal ? Math.round(ms) : Math.floor(ms));
  const seconds = Math.floor(time / 1000);
  const clock = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return decimal ? `${clock}${decimal}${pad(time % 1000, 3)}` : clock;
}

function chapters(clips: readonly TimedHighlight[]): string {
  const perSecond = new Map<number, Highlight>();
  for (const { highlight, startMs } of clips) {
    const second = Math.floor(startMs / 1000);
    if (second <= 0 || highlight.score < 2) continue;
    const existing = perSecond.get(second);
    if (!existing || existing.score < highlight.score) perSecond.set(second, highlight);
  }
  return ['00:00:00 开局', ...Array.from(perSecond, ([second, highlight]) =>
    `${formatTime(second * 1000)} ${highlight.title}`)].join('\n') + '\n';
}

function csvField(value: string | number): string {
  const field = String(value);
  return /[",\n\r]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
}

function csv(clips: readonly TimedHighlight[]): string {
  const rows = clips.map(({ highlight, startMs, endMs }) => [
    formatTime(startMs, '.'), formatTime(endMs, '.'), ((endMs - startMs) / 1000).toFixed(3),
    highlight.day, highlight.kind, highlight.score, highlight.title, highlight.detail, highlight.seats.join('/'),
  ].map(csvField).join(','));
  return '\ufeff' + ['开始,结束,时长秒,第几天,类型,评分,标题,说明,座位', ...rows].join('\r\n') + '\r\n';
}

function srt(cues: TimedText[]): string {
  const entries = cues.sort((a, b) => a.startMs - b.startMs).map(({ text, startMs, endMs }, i) =>
    `${i + 1}\n${formatTime(startMs, ',')} --> ${formatTime(Math.max(startMs, endMs), ',')}\n${text}`);
  return entries.length ? entries.join('\n\n') + '\n' : '';
}

function subtitleText(text: string): string {
  return text.split(/\r\n|[\n\r]/).map((line) => line.trim()).filter(Boolean).join('\n');
}

function spokenCues(text: string, speaker: string, media: EventMedia | undefined, span: TimelineSpan,
  timebase: Timebase): TimedText[] {
  const { startMs, endMs } = span;
  if (!media?.captions?.length) {
    const cleaned = subtitleText(text);
    return cleaned ? [{ startMs, endMs, text: speaker + cleaned }] : [];
  }
  const duration = endMs - startMs;
  const scale = timebase === 'replay' ? 1 : media.durationMs > 0 ? duration / media.durationMs : 0;
  const offset = (ms: number) => startMs + Math.max(0, ms * scale);
  return media.captions.flatMap((caption) => {
    const cleaned = subtitleText(caption.text);
    return cleaned ? [{ startMs: offset(caption.startMs), endMs: offset(caption.endMs), text: speaker + cleaned }] : [];
  });
}

function subtitles({ replay, timebase, view }: ExportInput, timeline: readonly TimelineSpan[]): string {
  const events = new Map(replay.events.map((event) => [event.seq, event]));
  const commentary = new Map(replay.commentary?.map((item) => [item.line.id, item]));
  const names = new Map(replay.config.seats.map(({ seat, name }) => [seat, name]));
  return srt(timeline.flatMap((span) => {
    if (span.commentaryId !== undefined) {
      const entry = commentary.get(span.commentaryId);
      return entry ? spokenCues(entry.line.text, '解说：', entry.media, span, timebase) : [];
    }
    const event = events.get(span.seq);
    if (!event) return [];
    const media = replay.media[event.seq];
    if (event.type === 'narrate') return spokenCues(event.text, '法官：', media, span, timebase);
    if (event.type === 'speech' || (event.type === 'wolf_chat' && view === 'god')) {
      const name = names.get(event.seat);
      const speaker = `${event.seat}号${name ? ` ${name}` : ''}：`;
      return spokenCues(event.text, speaker, media, span, timebase);
    }
    return [];
  }));
}

const files = {
  chapters: { extension: 'txt', mime: 'text/plain' },
  csv: { extension: 'csv', mime: 'text/csv' },
  srt: { extension: 'srt', mime: 'application/x-subrip' },
  subtitles: { extension: 'srt', mime: 'application/x-subrip' },
};

export function formatExport(format: ExportFormat, input: ExportInput): { filename: string; mime: string; text: string } {
  const { replay, timebase, view } = input;
  const highlights = highlightsFor(detectHighlights(replay.events), view);
  const timeline = buildTimeline(replay, { timebase, view });
  if (!timeline) throw new ExportError('这局没有直播时刻记录，请改用回放时间线导出。');

  const board = BOARDS.find(({ id }) => id === replay.config.boardId);
  if (!board) throw new ExportError('这局回放的板子无法识别。');
  const date = new Date(replay.config.createdAt);
  if (Number.isNaN(date.getTime())) throw new ExportError('这局回放的开局日期无效。');
  const stamp = `${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}`;
  const { extension, mime } = files[format];
  const filename = `月夜议会-${board.name}-${stamp}-${format}.${extension}`;

  if (format === 'subtitles') return { filename, mime, text: subtitles(input, timeline) };
  const clips = timedHighlights(highlights, timeline);
  switch (format) {
    case 'chapters': return { filename, mime, text: chapters(clips) };
    case 'csv': return { filename, mime, text: csv(clips) };
    case 'srt': return { filename, mime, text: srt(clips.map(({ highlight, startMs, endMs }) => ({
      startMs, endMs: Math.max(endMs, startMs + 2000),
      text: `${'★'.repeat(highlight.score)} ${highlight.title}\n${subtitleText(highlight.detail).replaceAll('\n', ' ')}`,
    }))) };
  }
}
