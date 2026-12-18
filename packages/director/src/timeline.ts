import { canSee, type ReplayCommentary, type ReplayFile, type Timebase, type TimelineSpan } from '@ww/shared';

/** 观看时间线和片段清单的视角。 */
export type DirectorView = 'god' | 'audience';
type TimelineReplay = Pick<ReplayFile, 'events' | 'media' | 'commentary' | 'airedAt' | 'commentaryAiredAt'>;

interface Segment {
  span: Pick<TimelineSpan, 'seq' | 'commentaryId'>;
  visible: boolean;
  durationMs: number;
  airedAt?: number;
}

export function buildTimeline(replay: TimelineReplay, { timebase, view }: { timebase: Timebase; view: DirectorView }):
  TimelineSpan[] | undefined {
  if (timebase === 'live' && replay.airedAt === undefined) return;

  const byEvent = new Map<number, ReplayCommentary[]>();
  for (const item of replay.commentary ?? []) {
    const after = byEvent.get(item.line.afterSeq);
    if (after) after.push(item);
    else byEvent.set(item.line.afterSeq, [item]);
  }

  const segments: Segment[] = [];
  for (const event of [...replay.events].sort((a, b) => a.seq - b.seq)) {
    const { seq } = event;
    segments.push({ span: { seq }, visible: canSee(event.vis, { kind: view }),
      durationMs: replay.media[seq]?.durationMs ?? 0, airedAt: replay.airedAt?.[seq] });
    for (const { line, media } of byEvent.get(seq) ?? []) {
      segments.push({ span: { seq, commentaryId: line.id }, visible: canSee(line.vis, { kind: view }),
        durationMs: media.durationMs, airedAt: replay.commentaryAiredAt?.[line.id] });
    }
  }

  if (timebase === 'live') return liveTimeline(segments);
  let cursor = 0;
  return segments.filter(({ visible }) => visible).map(({ span, durationMs }) => {
    const startMs = cursor;
    cursor += durationMs;
    return { ...span, startMs, endMs: cursor };
  });
}

function liveTimeline(segments: Segment[]): TimelineSpan[] {
  // 接连缺少直播时刻时，后一个已知时刻仍是整段回退区间的上限。
  const nextAiredAt: number[] = [];
  let next = Infinity;
  for (let i = segments.length - 1; i >= 0; i--) {
    nextAiredAt[i] = next;
    next = segments[i].airedAt ?? next;
  }

  let cursor = 0;
  const timed = segments.map(({ span, durationMs, airedAt, visible }, i) => {
    const startMs = airedAt ?? cursor;
    const endMs = Math.max(startMs, Math.min(startMs + durationMs, nextAiredAt[i]));
    cursor = endMs;
    return { ...span, startMs, endMs, visible };
  }).sort((a, b) => a.startMs - b.startMs);

  // 先用完整直播队列截断，两个视角才会对齐同一份录像。
  return timed.flatMap(({ visible, ...span }, i) => visible
    ? [{ ...span, endMs: Math.min(span.endMs, timed[i + 1]?.startMs ?? Infinity) }]
    : []);
}
