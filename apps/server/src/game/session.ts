import { setMaxListeners } from 'node:events';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { commentaryCue } from '@ww/director';
import {
  GameAbortedError, NARRATOR_VOICE, canSee, getBoard, getPersona, isPrivateDecision, randomLegalResponse, reduceEvents,
  type AgentTrace, type ClientMessage, type CommentaryLine, type Commentator, type CreateAgent, type CreateCommentator, type DecisionRequest, type DecisionResponse, type EventMedia,
  type EventOf, type GameConfig, type GameEvent, type GameResult, type PlayerAgent, type ProviderProfile,
  type PublicGameInfo, type ReplayCommentary, type ReplayFile, type RunGame, type Viewer, type ViewerSpec,
} from '@ww/shared';
import { clock, type Clock } from '../clock';
import { COMMENTARY_NAMES, DECISION_NAMES } from '../labels';
import { baseDuration, speechDuration } from '../pacing';
import { Presenter } from '../presenter';
import { redactKey } from '../stores/providers';
import type { ReplayStore } from '../stores/replays';
import type { StatsStore } from '../stores/stats';
import type { SpeechService } from '../tts';
import { InputError } from '../validation';
import { legalDecision } from './decisions';
import type { Hub, Peer } from './hub';

export interface SessionDependencies {
  runGame: RunGame;
  createAgent: CreateAgent;
  createCommentator: CreateCommentator;
  tts: SpeechService;
  hub: Hub;
  replays: ReplayStore;
  stats: StatsStore;
  logsDir: string;
  clock?: Clock;
  pacingScale?: number;
  humanSpeechMs?: number;
  humanDecisionMs?: number;
  offlineDecisionMs?: number;
  commentaryWaitMs?: number;
  finaleWaitMs?: number;
  log?: (message: string) => void;
}

interface Agent {
  player: PlayerAgent;
  provider: ProviderProfile | null;
}

interface Pending {
  request: DecisionRequest;
  deadline: number;
  finish(response?: DecisionResponse): void;
  reconnect(): void;
}

type Control = Extract<ClientMessage, { t: 'control' }>;

export function createGameSession(options: {
  config: GameConfig;
  providers: { get(id: string): ProviderProfile | undefined };
  deps: SessionDependencies;
}): GameSession {
  return new GameSession(options.config, options.providers, options.deps);
}

export class GameSession {
  private readonly board;
  private readonly clock: Clock;
  private readonly hub: Hub;
  private readonly presenter: Presenter;
  private readonly humanSeats: number[];
  private readonly controller = new AbortController();
  private readonly events: GameEvent[] = [];
  private readonly aired: GameEvent[] = [];
  private readonly airedAt: Record<number, number> = {};
  private readonly commentaryAiredAt: Record<string, number> = {};
  private readonly commentary: ReplayCommentary[] = [];
  private firstAiredAt?: number;
  private readonly commentator?: { player: Commentator; model: string };
  private readonly deals = new Map<number, EventOf<'deal'>>();
  private readonly airedWolves = new Set<number>();
  private readonly media: Record<number, EventMedia> = {};
  private readonly traces: AgentTrace[] = [];
  private readonly requestTraces = new Map<string, AgentTrace[]>();
  private readonly fallbacks = new Map<number, number>();
  private readonly agents = new Map<number, Agent>();
  private readonly pending = new Map<string, Pending>();
  private readonly cancelledOnStop: DecisionRequest[] = [];
  private readonly decisions = new Set<Promise<DecisionResponse>>();
  private readonly logPath: string;
  private logWrites = Promise.resolve();
  private result: GameResult | null = null;
  private status: PublicGameInfo['status'] = 'running';
  private completion?: Promise<void>;

  constructor(readonly config: GameConfig, providers: { get(id: string): ProviderProfile | undefined }, private readonly deps: SessionDependencies) {
    this.board = getBoard(config.boardId);
    this.clock = deps.clock ?? clock;
    this.hub = deps.hub;
    this.logPath = join(deps.logsDir, config.gameId + '.jsonl');
    this.humanSeats = config.seats.filter(({ brain }) => brain.kind === 'human').map(({ seat }) => seat);
    setMaxListeners(Math.max(10, this.humanSeats.length + 3), this.controller.signal);
    const seats = config.seats.map(({ seat, name }) => ({ seat, name }));
    const agents = config.seats.flatMap((seat) => {
      if (seat.brain.kind === 'human') return [];
      const provider = seat.brain.kind === 'llm' ? providers.get(seat.brain.providerId) : null;
      if (seat.brain.kind === 'llm' && !provider?.enabled) {
        throw new InputError(seat.seat + '号座位的模型档案不存在或未启用');
      }
      return [{ seat, provider: provider ?? null }];
    });
    const commentary = config.presentation.commentary;
    const commentaryProvider = commentary?.enabled ? providers.get(commentary.providerId) : undefined;
    if (commentary?.enabled && !commentaryProvider?.enabled) throw new InputError('解说模型档案不存在或未启用');
    try {
      for (const { seat, provider } of agents) {
        const player = deps.createAgent({
          seat, provider, persona: getPersona(seat.personaId), board: this.board, rules: config.rules, seats,
          speechMaxChars: config.presentation.speechMaxChars, seed: config.seed,
          onTrace: (trace) => {
            if (trace.seat === seat.seat) this.requestTraces.get(trace.requestId)?.push(trace);
          },
        });
        this.agents.set(seat.seat, { player, provider });
      }
      if (commentary?.enabled && commentaryProvider) {
        const player = deps.createCommentator({
          provider: commentaryProvider, board: this.board, rules: config.rules, perspective: commentary.perspective,
          maxChars: commentary.maxChars, seats: config.seats.map(({ seat, name, modelLabel }) => ({ seat, name, modelLabel })),
        });
        this.commentator = { player, model: commentaryProvider.model };
      }
    } catch (error) {
      this.disposeAgents();
      throw error;
    }
    this.presenter = new Presenter({
      clock: this.clock, scale: deps.pacingScale, speed: config.presentation.speed, voiceWolfChat: config.presentation.voiceWolfChat,
      commentaryWaitMs: deps.commentaryWaitMs, finaleWaitMs: deps.finaleWaitMs,
      prepare: (event) => this.prepare(event),
      onEvent: (event, media, replayMedia) => {
        this.airedAt[event.seq] = this.elapsed();
        this.aired.push(event);
        if (event.type === 'deal' && event.role === 'werewolf') this.airedWolves.add(event.seat);
        this.media[event.seq] = replayMedia;
        this.hub.broadcast({ t: 'event', event, media }, (viewer) => canSee(event.vis, this.viewer(viewer)));
      },
      onCommentary: commentary?.enabled ? (cue, text, afterSeq, media, replayMedia) => {
        const line = { id: `c${this.commentary.length + 1}`, cue, afterSeq, text, vis: commentary.perspective };
        this.commentaryAiredAt[line.id] = this.elapsed();
        this.commentary.push({ line, media: replayMedia });
        this.hub.broadcast({ t: 'commentary', line, media }, (viewer) => seesCommentary(line, viewer));
      } : undefined,
      onPlayback: (playback) => this.hub.broadcast({ t: 'playback', playback }),
    });
  }

  get info(): PublicGameInfo {
    return {
      gameId: this.config.gameId, board: this.board, rules: this.config.rules, presentation: this.config.presentation,
      seats: this.config.seats.map(({ brain, ...seat }) => ({ ...seat, brainKind: brain.kind })),
      status: this.status, humanSeats: this.humanSeats,
    };
  }

  start(): Promise<void> {
    if (this.completion) return this.completion;
    this.hub.broadcast({ t: 'game', game: this.info });
    this.hub.each((peer, viewer) => {
      if (viewer.kind === 'seat' && !this.humanSeats.includes(viewer.seat)) {
        peer.token = undefined;
        peer.viewer = { kind: 'audience' };
        this.welcome(peer, peer.viewer);
      }
    });
    this.hub.broadcast({ t: 'playback', playback: this.presenter.playback });
    this.completion = this.run();
    return this.completion;
  }

  async stop(): Promise<void> {
    if (this.status === 'running' && !this.result && !this.controller.signal.aborted) {
      this.controller.abort();
      this.presenter.stop();
    }
    await this.completion;
  }

  welcome(peer: Peer, spec: ViewerSpec): void {
    const viewer = this.viewer(spec);
    peer.send({
      t: 'welcome', viewer, host: peer.host, game: this.info, playback: this.presenter.playback,
      events: this.aired.filter((event) => canSee(event.vis, viewer)),
      commentary: this.commentary.filter(({ line }) => seesCommentary(line, viewer)),
    });
    if (viewer.kind === 'seat') {
      for (const item of this.pending.values()) {
        if (item.request.seat !== viewer.seat) continue;
        item.reconnect();
        const deadlineMs = Math.ceil(item.deadline - this.clock.now());
        if (deadlineMs > 0) {
          peer.send({ t: 'request', request: item.request, deadlineMs });
        }
      }
    }
    if (this.result && this.status === 'finished') peer.send({ t: 'result', result: this.result });
  }

  submit(peer: Peer, requestId: string, input: unknown): boolean {
    const viewer = peer.viewer;
    if (viewer?.kind !== 'seat') return false;
    const pending = this.pending.get(requestId);
    if (!pending || pending.request.seat !== viewer.seat || this.clock.now() >= pending.deadline) return false;
    const response = legalDecision(pending.request, input);
    if (!response) return false;
    pending.finish(response);
    // 同座位的其他连接同步已答状态，避免把成功提交提示成超时。
    this.hub.each((other, spec) => {
      if (other !== peer && spec.kind === 'seat' && spec.seat === viewer.seat) this.welcome(other, spec);
    });
    return true;
  }

  async control(message: Control): Promise<void> {
    if (this.status !== 'running' || this.result) return;
    switch (message.action) {
      case 'pause': this.presenter.pause(); break;
      case 'resume': this.presenter.resume(); break;
      case 'skip': this.presenter.skip(); break;
      case 'speed': this.presenter.setSpeed(message.value); break;
      case 'stop': await this.stop(); break;
    }
  }

  private viewer(spec: ViewerSpec): Viewer {
    return spec.kind === 'seat' ? { ...spec, isWolf: this.airedWolves.has(spec.seat) } : spec;
  }

  private elapsed(): number {
    const now = this.clock.now();
    this.firstAiredAt ??= now;
    return Math.round(now - this.firstAiredAt);
  }

  private offerCommentary(event: GameEvent): void {
    const config = this.config.presentation.commentary;
    const commentator = this.commentator;
    if (!config || !commentator) return;
    const cue = commentaryCue(event, this.events);
    if (!cue) return;
    const events = this.events.filter((item) => config.perspective === 'god' || item.vis === 'public');
    const previous = this.commentary.map(({ line }) => line.text);
    const started = this.clock.now();
    let latencyMs: number | undefined;
    this.presenter.offerCommentary(cue, async (signal) => {
      try {
        const text = await commentator.player.comment(cue, events, previous, signal);
        if (!text || signal.aborted) return;
        if (this.config.presentation.tts && config.voice.engine !== 'none') {
          const media = await this.deps.tts.synthesize(text, config.voice, signal);
          if (media.durationMs > 0) return { text, media };
          return;
        }
        return { text, media: { durationMs: speechDuration(text) } };
      } finally {
        latencyMs = Math.round(this.clock.now() - started);
      }
    }, (status) => {
      const latency = latencyMs ?? Math.round(this.clock.now() - started);
      (this.deps.log ?? console.log)(`解说 · ${COMMENTARY_NAMES[cue.kind]} · ${commentator.model} · ${latency}毫秒 · ${status}`);
    });
  }

  private async prepare(event: GameEvent): Promise<EventMedia | undefined> {
    if (!this.config.presentation.tts) return;
    if (event.type === 'narrate') return this.deps.tts.synthesize(event.text, NARRATOR_VOICE);
    if (event.type === 'speech' || (event.type === 'wolf_chat' && this.config.presentation.voiceWolfChat)) {
      return this.deps.tts.synthesize(event.text, this.config.seats[event.seat - 1].voice);
    }
  }

  private async run(): Promise<void> {
    const { gameId, seed, rules, roleAssignment } = this.config;
    try {
      const { winner, reason, days, roles, survivors, eventCount } = await this.deps.runGame(
        { gameId, seed, board: this.board, rules, roleAssignment },
        {
          signal: this.controller.signal,
          emit: async (event) => {
            this.events.push(event);
            if (event.type === 'deal') this.deals.set(event.seat, event);
            this.offerCommentary(event);
            await this.presenter.enqueue(event);
          },
          decide: (request) => {
            const decision = this.decide(request).finally(() => this.decisions.delete(decision));
            this.decisions.add(decision);
            return decision;
          },
        },
      );
      await this.presenter.finish();
      if (this.controller.signal.aborted) throw new GameAbortedError();
      this.result = { gameId, winner, reason, days, roles, survivors, eventCount };
    } catch (error) {
      this.status = 'aborted';
      this.controller.abort();
      this.presenter.stop();
      if (!(error instanceof GameAbortedError)) this.reportError('对局运行失败，已中止');
    }
    await Promise.allSettled(this.decisions);
    this.disposeAgents();
    try { this.commentator?.player.dispose?.(); } catch { this.reportError('释放解说员时发生错误'); }
    await this.logWrites;
    const media = Object.fromEntries(this.events.map((event) => [
      event.seq, this.media[event.seq] ?? { durationMs: baseDuration(event, this.config.presentation.voiceWolfChat) },
    ]));
    const replay: ReplayFile = { version: 1, config: this.config, events: this.events, media, result: this.result, traces: this.traces,
      commentary: this.commentary, airedAt: this.airedAt, commentaryAiredAt: this.commentaryAiredAt };
    try {
      await this.deps.replays.save(replay);
      if (this.result) await this.deps.stats.add(this.config, this.result, this.fallbacks);
    } catch {
      this.reportError('保存回放或统计失败，请检查数据目录');
    }

    if (this.result) {
      this.status = 'finished';
      this.hub.broadcast({ t: 'result', result: this.result });
    } else {
      this.hub.each((peer, viewer) => this.welcome(peer, viewer));
      for (const request of this.cancelledOnStop) this.cancelRequest(request);
    }
  }

  private async decide(request: DecisionRequest): Promise<DecisionResponse> {
    if (this.controller.signal.aborted) throw new GameAbortedError();
    const { seat, kind } = request;
    const thinking = (active: boolean) => this.hub.broadcast({ t: 'thinking', seats: [seat], kind, active }, (viewer) =>
      // 猎人放弃开枪时，引擎也会把该事件留在本人视角。
      (!isPrivateDecision(kind) && kind !== 'hunter_shoot') || viewer.kind === 'god' || (viewer.kind === 'seat' && viewer.seat === seat),
    );
    thinking(true);
    try {
      const agent = this.agents.get(seat);
      const response = agent ? await this.askAgent(request, agent) : await this.askHuman(request);
      if (response.meta?.fallback) this.fallbacks.set(seat, (this.fallbacks.get(seat) ?? 0) + 1);
      return response;
    } finally {
      thinking(false);
    }
  }

  private async askHuman(request: DecisionRequest): Promise<DecisionResponse> {
    await this.presenter.idle();
    const signal = this.controller.signal;
    if (signal.aborted) throw new GameAbortedError();
    const limit = request.kind === 'speech' ? this.deps.humanSpeechMs ?? 150_000 : this.deps.humanDecisionMs ?? 60_000;
    // 引擎的编号只在单局内唯一，旧连接延迟提交时不能命中新局的同编号请求。
    const wireRequest = { ...request, id: this.config.gameId + ':' + request.id };
    return new Promise((resolve, reject) => {
      const accepts = (viewer: ViewerSpec) => viewer.kind === 'seat' && viewer.seat === request.seat;
      const finish = (response?: DecisionResponse) => {
        if (!this.pending.delete(wireRequest.id)) return;
        this.clock.clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (response) {
          resolve(response);
        } else if (signal.aborted) {
          this.cancelledOnStop.push(wireRequest);
          reject(new GameAbortedError());
        } else {
          this.cancelRequest(wireRequest);
          resolve(this.fallback(request, '真人决策超时'));
        }
      };
      const abort = () => finish();
      const started = this.clock.now();
      let offline = !this.hub.seatOnline(request.seat);
      const initialLimit = offline ? this.deps.offlineDecisionMs ?? 15_000 : limit;
      let timer = this.clock.setTimeout(abort, initialLimit);
      const item: Pending = {
        request: wireRequest, deadline: started + initialLimit, finish,
        reconnect: () => {
          if (!offline) return;
          const now = this.clock.now();
          if (now >= item.deadline || now >= started + limit) {
            item.deadline = now;
            finish();
            return;
          }
          offline = false;
          item.deadline = started + limit;
          this.clock.clearTimeout(timer);
          timer = this.clock.setTimeout(abort, item.deadline - now);
        },
      };
      this.pending.set(wireRequest.id, item);
      signal.addEventListener('abort', abort, { once: true });
      this.hub.broadcast({ t: 'request', request: wireRequest, deadlineMs: initialLimit }, accepts);
    });
  }

  private cancelRequest(request: DecisionRequest): void {
    this.hub.broadcast({ t: 'request_cancel', requestId: request.id }, (viewer) =>
      viewer.kind === 'seat' && viewer.seat === request.seat,
    );
  }

  private async askAgent(request: DecisionRequest, { player, provider }: Agent): Promise<DecisionResponse> {
    const started = this.clock.now();
    const traceBuffer: AgentTrace[] = [];
    this.requestTraces.set(request.id, traceBuffer);
    const timeout = new AbortController();
    const signal = this.controller.signal;
    const call = AbortSignal.any([signal, timeout.signal]);
    const timer = this.clock.setTimeout(() => timeout.abort(new Error('AI 决策超时')), (provider?.timeoutMs ?? 90_000) + 5000);
    let response: DecisionResponse | undefined;
    let error: string | undefined;
    let onAbort: (() => void) | undefined;

    try {
      const deal = this.deals.get(request.seat);
      if (!deal) throw new Error('座位尚未发牌');
      const viewer: Viewer = { kind: 'seat', seat: request.seat, isWolf: deal.role === 'werewolf' };
      const events = this.events.filter((event) => canSee(event.vis, viewer));
      const raw = await new Promise<DecisionResponse>((resolve, reject) => {
        onAbort = () => reject(call.reason);
        call.addEventListener('abort', onAbort, { once: true });
        Promise.resolve().then(() => {
          call.throwIfAborted();
          return player.decide(request, {
            role: deal.role, teammates: [...deal.teammates], events, state: reduceEvents(events), signal: call,
          });
        }).then(resolve, reject);
      });
      const decision = legalDecision(request, raw);
      if (!decision) throw new Error('AI 返回的决策不合法');
      response = { ...decision, thought: raw.thought, meta: raw.meta };
      return response;
    } catch (cause) {
      error = redactKey(cause instanceof Error ? cause.message : 'AI 决策失败', provider?.apiKey);
      if (signal.aborted) throw new GameAbortedError();
      response = this.fallback(request, error ?? 'AI 决策失败');
      return response;
    } finally {
      this.clock.clearTimeout(timer);
      if (onAbort) call.removeEventListener('abort', onAbort);
      this.requestTraces.delete(request.id);
      const latencyMs = Math.round(this.clock.now() - started);
      const fallback = response?.meta?.fallback === true;
      if (traceBuffer.length === 0 || error || (fallback && !traceBuffer.some((trace) => trace.fallback))) {
        traceBuffer.push({
          seat: request.seat, requestId: request.id, kind: request.kind,
          provider: provider?.id ?? 'scripted', model: provider?.model ?? this.config.seats[request.seat - 1].modelLabel,
          latencyMs, ok: !!response && !fallback, fallback, error: error ?? response?.meta?.error,
        });
      }
      this.writeTraces(traceBuffer, provider?.apiKey);
      const model = provider?.model ?? this.config.seats[request.seat - 1].modelLabel;
      (this.deps.log ?? console.log)(`${request.seat}号座位 ${DECISION_NAMES[request.kind]} · ${model} · ${latencyMs}毫秒 · ${fallback ? '代打' : response ? '完成' : '中止'}`);
    }
  }

  private fallback(request: DecisionRequest, error: string): DecisionResponse {
    return { ...randomLegalResponse(request), meta: { fallback: true, error } };
  }

  private writeTraces(traces: AgentTrace[], key?: string): void {
    const records = traces.map((trace) => ({
      ...trace, rawOutput: redactKey(trace.rawOutput, key), error: redactKey(trace.error, key),
    }));
    this.traces.push(...records);
    this.logWrites = this.logWrites.then(async () => {
      await mkdir(dirname(this.logPath), { recursive: true });
      await appendFile(this.logPath, records.map((trace) => JSON.stringify(trace)).join('\n') + '\n', { mode: 0o600 });
    }).catch(() => this.reportError('写入 AI 决策日志失败，请检查数据目录'));
  }

  private disposeAgents(): void {
    for (const { player } of this.agents.values()) {
      try { player.dispose?.(); } catch { this.reportError('释放 AI 代理时发生错误'); }
    }
  }

  private reportError(message: string): void {
    (this.deps.log ?? console.error)(message);
    this.hub.broadcast({ t: 'error', message });
  }
}

/** 解说只发给上帝视角；只用了公开信息的解说也发给悬念视角。玩家视角永远收不到。 */
function seesCommentary(line: CommentaryLine, viewer: ViewerSpec): boolean {
  return viewer.kind === 'god' || (viewer.kind === 'audience' && line.vis === 'public');
}
