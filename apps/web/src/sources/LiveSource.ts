import type { ClientMessage, DecisionResponse, ServerMessage, ViewerSpec } from '@ww/shared';
import { acceptRoom, clearCredential, helloFor, roomSocketUrl, setHost, useRoom, type SeatCredential } from '../room/store';
import { acceptCommentary, acceptEvent, clearCommentary, clearTable, elapsed, restoreTable, setPlayback, useTable } from '../store/table';
import { toast } from '../ui/toast';
import type { Control, EventSource } from './source';

export class LiveSource implements EventSource {
  private socket?: WebSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setInterval>;
  private commentaryTimer?: ReturnType<typeof setTimeout>;
  private helloCredential?: SeatCredential;
  private attempts = 0;
  private lastMessage = 0;
  private disposed = false;
  private submittedRequest?: string;

  constructor(private viewer: ViewerSpec) {}

  start() {
    this.open();
  }

  private open() {
    let socket: WebSocket;
    try { socket = new WebSocket(roomSocketUrl()); }
    catch { this.reconnect(); return; }
    this.socket = socket;
    this.lastMessage = performance.now();
    socket.onopen = () => this.hello();
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      this.lastMessage = performance.now();
      try { this.receive(JSON.parse(data as string) as ServerMessage); }
      catch { toast('收到无法读取的对局消息。'); }
    };
    socket.onclose = () => {
      if (this.socket === socket && !this.disposed) this.reconnect();
    };
    socket.onerror = () => socket.close();
    this.watchdog = setInterval(() => {
      if (performance.now() - this.lastMessage > 27000) socket.close();
      else this.send({ t: 'ping' });
    }, 10000);
  }

  private reconnect() {
    clearInterval(this.watchdog);
    clearTimeout(this.commentaryTimer);
    useTable.setState({ connection: 'reconnecting', pending: null, selected: null, thinking: [] });
    setPlayback({ ...useTable.getState().playback, paused: true });
    this.retry = setTimeout(() => this.open(), Math.min(8000, 750 * 2 ** this.attempts++));
  }

  private hello() {
    const credential = useRoom.getState().credential;
    const message = helloFor(this.viewer, credential);
    this.helloCredential = message.token ? credential ?? undefined : undefined;
    return this.send(message);
  }

  private joinAgain(message?: string) {
    if (this.helloCredential) clearCredential(this.helloCredential);
    if (message) toast(message);
    this.dispose();
    window.location.replace('#/join');
  }

  private scheduleCommentary() {
    clearTimeout(this.commentaryTimer);
    const { commentary, playback } = useTable.getState();
    if (!commentary || playback.paused) return;
    const remaining = Math.max(0, commentary.media.durationMs - elapsed(commentary.clock, playback));
    this.commentaryTimer = setTimeout(clearCommentary, remaining / playback.speed);
  }

  private receive(message: ServerMessage) {
    const state = useTable.getState();
    switch (message.t) {
      case 'welcome':
        if (message.host !== undefined) setHost(message.host);
        if (this.viewer.kind === 'seat' && (message.viewer.kind !== 'seat' || message.viewer.seat !== this.viewer.seat)) {
          this.joinAgain('座位凭证已失效，请重新入座。');
          break;
        }
        clearTimeout(this.commentaryTimer);
        this.attempts = 0;
        this.submittedRequest = undefined;
        restoreTable(message.game, message.viewer, message.events, message.playback,
          { commentary: message.commentary ?? (state.game?.gameId === message.game?.gameId ? state.commentaryLog : undefined) });
        break;
      case 'game': {
        clearTimeout(this.commentaryTimer);
        this.submittedRequest = undefined;
        const viewer = state.viewer.kind === 'seat' ? { ...state.viewer, isWolf: false } : state.viewer;
        restoreTable(message.game, viewer, [], { paused: false, speed: message.game.presentation.speed });
        break;
      }
      case 'event':
        if (state.connection === 'ready') {
          // 服务端的直播时长已经应用当前倍率，本地时钟使用原倍率计时。
          acceptEvent(message.event, { ...message.media, durationMs: message.media.durationMs * state.playback.speed });
        }
        break;
      case 'commentary':
        if (state.connection === 'ready') {
          acceptCommentary(message.line, { ...message.media, durationMs: message.media.durationMs * state.playback.speed });
          this.scheduleCommentary();
        }
        break;
      case 'room': {
        acceptRoom(message.room);
        // 房间关闭（或旁观被关掉）后，这条连接在服务端已经没有视角了。
        // 对局还在进行的让他打完这一局；否则访客留在牌桌上没有意义，带回入座页。
        const lostSeat = this.viewer.kind === 'seat' && !!this.helloCredential && !useRoom.getState().credential;
        const lostWatch = this.viewer.kind === 'audience' && useRoom.getState().session?.host === false && !message.room?.allowSpectators;
        if ((lostSeat || lostWatch) && useTable.getState().game?.status !== 'running') this.joinAgain();
        break;
      }
      case 'thinking': {
        const seats = new Set(state.thinking);
        for (const seat of message.seats) {
          if (message.active) seats.add(seat);
          else seats.delete(seat);
        }
        useTable.setState({ thinking: [...seats] });
        break;
      }
      case 'request':
        if (state.viewer.kind === 'seat' && state.viewer.seat === message.request.seat) {
          this.submittedRequest = undefined;
          useTable.setState({ pending: { request: message.request, deadline: Date.now() + message.deadlineMs }, selected: null });
        }
        break;
      case 'request_cancel':
        if (state.pending?.request.id === message.requestId || this.submittedRequest === message.requestId) {
          this.submittedRequest = undefined;
          useTable.setState({ pending: null, selected: null });
          toast('已超时，系统代打');
        }
        break;
      case 'playback':
        setPlayback(message.playback);
        this.scheduleCommentary();
        break;
      case 'result':
        if (state.game?.gameId === message.result.gameId) {
          useTable.setState({ game: { ...state.game, status: 'finished' }, replayReady: true, pending: null, selected: null, thinking: [] });
        }
        break;
      case 'error':
        if (state.connection !== 'ready' && (this.viewer.kind === 'seat' || useRoom.getState().session?.host === false)) {
          this.joinAgain(message.message);
        } else toast(message.message);
        break;
      case 'pong': break;
    }
  }

  private send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  setView(viewer: ViewerSpec) {
    this.viewer = viewer;
    clearTimeout(this.commentaryTimer);
    clearTable();
    if (!this.hello()) useTable.setState({ connection: 'reconnecting' });
  }

  control(command: Control) {
    if (useRoom.getState().session?.host === false) return;
    if (useTable.getState().connection !== 'ready' || !this.send(command)) {
      toast('对局连接未就绪，请稍后重试。');
    } else if (command.action === 'skip') {
      clearTimeout(this.commentaryTimer);
      clearCommentary();
    }
  }

  submit(requestId: string, response: DecisionResponse): boolean {
    const pending = useTable.getState().pending;
    if (pending?.request.id !== requestId || Date.now() >= pending.deadline) return false;
    if (!this.send({ t: 'decision', requestId, response })) return false;
    this.submittedRequest = requestId;
    useTable.setState({ pending: null, selected: null });
    return true;
  }

  dispose() {
    this.disposed = true;
    clearInterval(this.watchdog);
    clearTimeout(this.retry);
    clearTimeout(this.commentaryTimer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }
}
