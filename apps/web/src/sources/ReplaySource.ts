import { buildTimeline } from '@ww/director';
import { canSee, type EventMedia, type GameEvent, type PublicGameInfo, type ReplayCommentary, type ReplayFile, type Viewer, type ViewerSpec } from '@ww/shared';
import { acceptCommentary, acceptEvent, clearCommentary, elapsed, restoreTable, setPlayback, useTable, type SceneClock } from '../store/table';
import { speedValue, type Control, type EventSource } from './source';

type Segment =
  | { seq: number; media: EventMedia; event: GameEvent }
  | { seq: number; media: EventMedia; line: ReplayCommentary['line'] };

export class ReplaySource implements EventSource {
  private timer?: ReturnType<typeof setTimeout>;
  private cursor = -1;
  private clock: SceneClock = { position: 0, since: 0 };
  private viewer: Viewer;
  private visible: GameEvent[] = [];
  private segments: Segment[] = [];
  private readonly media: Record<number, EventMedia>;
  private readonly eventsBySeq: Map<number, GameEvent>;
  readonly events: readonly GameEvent[];

  constructor(private readonly game: PublicGameInfo, events: GameEvent[],
    media: Record<number, EventMedia>, viewer: ViewerSpec,
    private readonly speed = 1, private readonly at?: number, readonly file?: ReplayFile) {
    this.events = [...events].sort((a, b) => a.seq - b.seq);
    this.eventsBySeq = new Map(this.events.map((event) => [event.seq, event]));
    this.media = media;
    this.viewer = this.resolveViewer(viewer);
    this.filter();
  }

  get timeline(): readonly GameEvent[] { return this.visible; }

  private resolveViewer(viewer: ViewerSpec): Viewer {
    if (viewer.kind !== 'seat') return viewer;
    if (!this.game.seats.some((seat) => seat.seat === viewer.seat)) return { kind: 'audience' };
    return {
      ...viewer,
      isWolf: this.events.some((event) => event.type === 'deal' && event.seat === viewer.seat && event.role === 'werewolf'),
    };
  }

  private filter() {
    this.visible = this.events.filter((event) => canSee(event.vis, this.viewer));
    if (this.viewer.kind === 'seat') {
      this.segments = this.visible.map((event) => ({ seq: event.seq, event, media: this.eventMedia(event) }));
      return;
    }
    const commentary = this.file?.commentary;
    const byId = new Map(commentary?.map((item) => [item.line.id, item]));
    // 公开解说可能接在隐藏事件后，直接以导出使用的时间线决定播出顺序。
    const timeline = buildTimeline({ events: [...this.events], media: this.media, commentary },
      { timebase: 'replay', view: this.viewer.kind }) ?? [];
    this.segments = timeline.map((span) => {
      const item = span.commentaryId === undefined ? undefined : byId.get(span.commentaryId);
      return item ? { ...item, seq: span.seq }
        : { seq: span.seq, event: this.eventsBySeq.get(span.seq)!, media: this.media[span.seq] ?? { durationMs: 0 } };
    });
  }

  start() {
    restoreTable(this.game, this.viewer, [], { speed: speedValue(this.speed), paused: this.at !== undefined });
    if (this.at === undefined) this.advance();
    else this.seek(this.at);
  }

  setView(viewer: ViewerSpec) {
    const prev = this.segments[this.cursor];
    const { playback } = useTable.getState();
    const position = elapsed(this.clock, playback);
    const previousLines = this.file?.commentary ?? [];
    this.viewer = this.resolveViewer(viewer);
    this.filter();
    if (!prev) {
      this.seek(0);
      return;
    }
    if ('line' in prev) {
      const oldOrder = previousLines.findIndex(({ line }) => line.id === prev.line.id);
      const next = this.segments.findIndex((segment) => segment.seq > prev.seq ||
        (segment.seq === prev.seq && 'line' in segment &&
          previousLines.findIndex(({ line }) => line.id === segment.line.id) >= oldOrder));
      this.cursor = (next === -1 ? this.segments.length : next) - 1;
      this.restoreAt(prev.seq, false);
      const retained = this.segments[this.cursor + 1];
      if (retained && 'line' in retained && retained.line.id === prev.line.id) {
        this.cursor++;
        acceptCommentary(retained.line, retained.media, position);
        this.resetClock(position);
        this.schedule();
      } else {
        this.resetClock(this.segments[this.cursor]?.media.durationMs ?? 0);
        if (!playback.paused) this.advance();
      }
      return;
    }

    const exact = this.segments.findIndex((segment) => segment.seq === prev.seq && 'event' in segment);
    const next = this.segments.findIndex((segment) => segment.seq >= prev.seq);
    this.cursor = exact >= 0 ? exact : (next === -1 ? this.segments.length : next) - 1;
    this.restoreAt(prev.seq, false);
    this.resetClock(exact >= 0 ? position : this.segments[this.cursor]?.media.durationMs ?? 0);
    this.schedule();
  }

  seek(seq: number) {
    const nearest = this.visible.findLast((event) => event.seq <= seq);
    const exact = nearest?.seq === seq;
    const next = this.segments.findIndex((segment) => segment.seq > seq);
    this.cursor = exact ? this.segments.findIndex((segment) => segment.seq === seq && 'event' in segment)
      : (next === -1 ? this.segments.length : next) - 1;
    this.restoreAt(seq, true);
    this.resetClock(exact ? 0 : this.segments[this.cursor]?.media.durationMs ?? 0);
    if (this.cursor === -1 && !useTable.getState().playback.paused) this.advance();
    else this.schedule();
  }

  private eventMedia(event: GameEvent): EventMedia {
    const media = this.media[event.seq] ?? { durationMs: 0 };
    if (event.type === 'deal' && this.viewer.kind === 'seat' && event.seat === this.viewer.seat) {
      return { ...media, durationMs: Math.max(1800, media.durationMs) };
    }
    return media;
  }

  private restoreAt(seq: number, present: boolean) {
    clearTimeout(this.timer);
    const history = this.visible.filter((event) => event.seq <= seq);
    const current = history.at(-1);
    const media = present && current ? { ...this.media, [current.seq]: this.eventMedia(current) } : this.media;
    const commentary = this.segments.slice(0, this.cursor + 1).filter((segment) => 'line' in segment);
    restoreTable(this.game, this.viewer, history, useTable.getState().playback, { media, present, seq: current?.seq, commentary });
  }

  private resetClock(position = 0) { this.clock = { position, since: performance.now() }; }

  private schedule() {
    clearTimeout(this.timer);
    const { playback, commentary } = useTable.getState();
    if (playback.paused || (this.cursor + 1 >= this.segments.length && !commentary)) return;
    const duration = this.segments[this.cursor]?.media.durationMs ?? 0;
    const remaining = Math.max(0, duration - elapsed(this.clock, playback));
    this.timer = setTimeout(() => this.advance(), remaining / playback.speed);
  }

  private advance() {
    clearTimeout(this.timer);
    // 只有占用播出时间的条目才需要等待。
    while (this.cursor + 1 < this.segments.length) {
      const segment = this.segments[++this.cursor];
      this.resetClock();
      if ('event' in segment) acceptEvent(segment.event, segment.media);
      else acceptCommentary(segment.line, segment.media);
      if (segment.media.durationMs > 0) {
        this.schedule();
        return;
      }
    }
    clearCommentary();
  }

  control(command: Control) {
    const { playback } = useTable.getState();
    this.resetClock(elapsed(this.clock, playback));
    switch (command.action) {
      case 'pause': setPlayback({ ...playback, paused: true }); break;
      case 'resume': setPlayback({ ...playback, paused: false }); break;
      case 'speed': setPlayback({ ...playback, speed: speedValue(command.value) }); break;
      case 'skip': this.advance(); return;
      case 'stop': this.dispose(); return;
    }
    this.schedule();
  }

  dispose() { clearTimeout(this.timer); }
}
