import type { CommentaryCue, EventMedia, GameEvent, PlaybackState } from '@ww/shared';
import { clock, type Clock } from './clock';
import { baseDuration, pacingScale, playbackSpeed } from './pacing';

interface Options {
  prepare(event: GameEvent): Promise<EventMedia | undefined>;
  onEvent(event: GameEvent, media: EventMedia, replayMedia: EventMedia): void;
  onCommentary?(cue: CommentaryCue, text: string, afterSeq: number, media: EventMedia, replayMedia: EventMedia): void;
  onPlayback(playback: PlaybackState): void;
  voiceWolfChat: boolean;
  speed?: number;
  scale?: number;
  clock?: Clock;
  commentaryWaitMs?: number;
  finaleWaitMs?: number;
}

interface Entry {
  event: GameEvent;
  media?: EventMedia;
  start(): void;
}

interface Active {
  started: boolean;
  start(): void;
}

type CommentaryStatus = '播出' | '作废' | '失败';
interface Commentary {
  cue: CommentaryCue;
  controller: AbortController;
  ready?: { text: string; media: EventMedia };
  report(status: CommentaryStatus): void;
}

const isSpeech = (event: GameEvent) => event.type === 'speech' || event.type === 'wolf_chat';

export class Presenter {
  private readonly queue: Entry[] = [];
  private readonly idleWaiters = new Set<() => void>();
  private readonly clock: Clock;
  private readonly scale: number;
  private paused = false;
  private speed: number;
  private stopped = false;
  private finishing = false;
  private current?: Active;
  private commentary?: Commentary;
  private lastSeq = 0;
  private remaining = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private timerStarted = 0;
  private commentaryTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: Options) {
    this.clock = options.clock ?? clock;
    this.scale = options.scale ?? pacingScale();
    this.speed = playbackSpeed(options.speed ?? 1);
  }

  get playback(): PlaybackState {
    return { paused: this.paused, speed: this.speed };
  }

  enqueue(event: GameEvent): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const timed = baseDuration(event, this.options.voiceWolfChat) > 0;
    return new Promise((resolve) => {
      const entry: Entry = { event, start: resolve };
      this.queue.push(entry);
      if (timed) {
        // 上一段演出期间也可以准备下一段语音。
        void Promise.resolve().then(() => this.options.prepare(event)).catch(() => undefined).then((audio) => {
          entry.media = { ...audio, durationMs: baseDuration(event, this.options.voiceWolfChat, audio) };
          this.pump();
        });
      } else {
        entry.media = { durationMs: 0 };
        resolve();
      }
      this.pump();
    });
  }

  offerCommentary(
    cue: CommentaryCue,
    prepare: (signal: AbortSignal) => Promise<Commentary['ready']>,
    report: Commentary['report'],
  ): void {
    if (this.stopped) return;
    this.dropCommentary('作废');
    const controller = new AbortController();
    const item: Commentary = { cue, controller, report };
    this.commentary = item;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return prepare(controller.signal);
    }).catch(() => undefined).then((ready) => {
      if (this.commentary !== item) return;
      if (ready) item.ready = ready;
      else this.dropCommentary('失败');
      this.pump();
    });
  }

  idle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.add(resolve));
  }

  finish(): Promise<void> {
    this.finishing = true;
    this.pump();
    return this.idle();
  }

  pause(): void {
    if (this.paused || this.stopped) return;
    this.clearTimer();
    this.paused = true;
    this.options.onPlayback(this.playback);
  }

  resume(): void {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.options.onPlayback(this.playback);
    this.pump();
  }

  skip(): void {
    if (!this.current?.started) return;
    this.finishCurrent();
    this.pump();
  }

  setSpeed(value: number): void {
    if (this.stopped || !Number.isFinite(value)) return;
    const speed = playbackSpeed(value);
    if (speed === this.speed) return;
    this.clearTimer();
    this.speed = speed;
    this.options.onPlayback(this.playback);
    this.pump();
  }

  stop(): void {
    this.stopped = true;
    this.clearCommentaryTimer();
    this.dropCommentary('作废');
    this.finishCurrent();
    for (const entry of this.queue.splice(0)) entry.start();
    this.resolveIdle();
  }

  private isIdle(): boolean {
    return !this.current && this.queue.length === 0 && (!this.finishing || !this.commentary);
  }

  private pump(): void {
    if (this.stopped || this.timer !== undefined) return;
    while (true) {
      if (this.current) {
        if (this.paused) return;
        if (!this.current.started) {
          this.current.started = true;
          this.current.start();
        }
        if (this.remaining > 0) {
          this.timerStarted = this.clock.now();
          this.timer = this.clock.setTimeout(() => {
            this.timer = undefined;
            this.finishCurrent();
            this.pump();
          }, this.remaining / this.speed);
          return;
        }
        this.finishCurrent();
      }
      const next = this.queue[0];
      const item = this.commentary;
      const finale = item?.cue.kind === 'finale';
      const beforeSpeech = !!next && !finale && isSpeech(next.event);
      if (item && this.lastSeq >= item.cue.seq && (!next || beforeSpeech)) {
        if (item.ready && !this.paused) {
          this.playCommentary(item, item.ready);
          continue;
        }
        // 等待从发言准备完成或终局播完开始，和演出倍速使用不同的计时器。
        if (!item.ready && beforeSpeech && next.media && !this.paused) {
          this.waitForCommentary(this.options.commentaryWaitMs ?? 2500);
          return;
        }
        if (!item.ready && !next && this.finishing && finale) {
          this.waitForCommentary(this.options.finaleWaitMs ?? 20_000);
          return;
        }
      }
      if (this.paused && next) return;
      if (!next) {
        if (this.finishing && item && !item.ready) this.dropCommentary('作废');
        if (!this.commentary) this.clearCommentaryTimer();
        if (this.isIdle()) this.resolveIdle();
        return;
      }
      if (!next.media) return;
      this.startEvent(next, next.media);
    }
  }

  private startEvent(entry: Entry, media: EventMedia): void {
    this.clearCommentaryTimer();
    this.queue.shift();
    this.current = { started: false, start: () => {
      const { event } = entry;
      if (isSpeech(event) && this.commentary && event.seq > this.commentary.cue.seq) this.dropCommentary('作废');
      this.lastSeq = event.seq;
      this.options.onEvent(event, this.scaled(media), media);
      entry.start();
    } };
  }

  private playCommentary(item: Commentary, { text, media }: NonNullable<Commentary['ready']>): void {
    this.clearCommentaryTimer();
    this.commentary = undefined;
    this.current = { started: false, start: () => {
      this.options.onCommentary?.(item.cue, text, this.lastSeq, this.scaled(media), media);
      item.report('播出');
    } };
  }

  private scaled(media: EventMedia): EventMedia {
    this.remaining = media.durationMs * this.scale;
    return { ...media, durationMs: this.remaining / this.speed };
  }

  private waitForCommentary(limit: number): void {
    if (this.commentaryTimer !== undefined) return;
    this.commentaryTimer = this.clock.setTimeout(() => {
      this.commentaryTimer = undefined;
      if (!this.commentary?.ready) this.dropCommentary('作废');
      this.pump();
    }, limit);
  }

  private clearCommentaryTimer(): void {
    if (this.commentaryTimer === undefined) return;
    this.clock.clearTimeout(this.commentaryTimer);
    this.commentaryTimer = undefined;
  }

  private dropCommentary(status: Exclude<CommentaryStatus, '播出'>): void {
    const item = this.commentary;
    if (!item) return;
    this.commentary = undefined;
    item.controller.abort();
    item.report(status);
  }

  private clearTimer(): void {
    if (this.timer === undefined) return;
    this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.remaining = Math.max(0, this.remaining - (this.clock.now() - this.timerStarted) * this.speed);
  }

  private finishCurrent(): void {
    this.clearTimer();
    this.current = undefined;
    this.remaining = 0;
  }

  private resolveIdle(): void {
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
  }
}
