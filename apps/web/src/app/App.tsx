import { BOARDS, type EventMedia, type PublicGameInfo, type ReplayFile } from '@ww/shared';
import { useEffect, useState } from 'react';
import { Mixer } from '../audio/mixer';
import { Lobby } from '../lobby/Lobby';
import { Join } from '../room/Join';
import { Room } from '../room/Room';
import { loadSession, refreshRoom, roomView, useRoom } from '../room/store';
import { LiveSource } from '../sources/LiveSource';
import { ReplaySource } from '../sources/ReplaySource';
import { speedValue, type EventSource } from '../sources/source';
import { clearTable } from '../store/table';
import { Table, TableStatus, resolveDefaultView } from '../table/Table';
import { Toasts } from '../ui/toast';
import { api, errorText, json } from './api';
import { guardedRoute, parseView, useRoute } from './router';

export function App() {
  const { path, params } = useRoute();
  const host = useRoom((state) => state.session?.host);
  const allowed = host === undefined ? path : guardedRoute(path, params, host);

  useEffect(() => {
    const controller = new AbortController();
    void loadSession(controller.signal);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (allowed !== path) window.location.replace('#/join');
  }, [path, allowed]);

  const table = allowed === '/table' || allowed.startsWith('/replay/');
  return <>{host !== undefined ? (table ? <TableRoute key={`${path}?${params}`} path={allowed} search={params.toString()} />
    : allowed === '/join' ? <Join />
    : allowed === '/room' ? <Room />
    : <Lobby tab={params.get('tab') ?? ''} params={params} />) : <TableStatus title="正在连接议会" loading />}<Toasts /></>;
}

function TableRoute({ path, search }: { path: string; search: string }) {
  const [session, setSession] = useState<{ source: EventSource; mixer: Mixer }>();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<string>();
  const params = new URLSearchParams(search);
  const demo = path === '/table' && params.get('demo') === '1';

  useEffect(() => {
    const values = new URLSearchParams(search);
    const controller = new AbortController();
    const viewer = parseView(values.get('view'));
    const speed = speedValue(Number(values.get('speed') ?? 1));
    const rawAt = values.get('at');
    const at = rawAt != null && /^\d+$/.test(rawAt) ? Number(rawAt) : undefined;
    let source: EventSource | undefined;
    let mixer: Mixer | undefined;
    clearTable();

    async function boot() {
      if (demo) {
        const { makeDemo, voiceDemo } = await import('../sources/demo');
        const seed = values.get('seed') || 'moon-council';
        const { game, events, media } = await makeDemo(values.get('board'), seed, controller.signal);
        // 演示也要有人声：整局台词先交给服务端合成（合成过的直接取缓存），最多等 45 秒，没配上的句子保持无声。
        const voiced = await voiceDemo(game, events, media,
          (text, voice, signal) => api<EventMedia>('/tts/preview', { ...json('POST', { text, voice }), signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }),
          AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
          (done, total) => setProgress(`正在准备配音 ${done} / ${total}`));
        if (controller.signal.aborted) return;
        game.presentation = { ...game.presentation, tts: voiced > 0 };
        const file: ReplayFile = {
          version: 1, result: null, events, media,
          config: { gameId: game.gameId, boardId: game.board.id, rules: game.rules, seed,
            seats: game.seats.map(({ brainKind: _, ...seat }) => ({ ...seat, brain: { kind: 'scripted', level: 'basic' } })),
            presentation: game.presentation, createdAt: new Date().toISOString() },
        };
        source = new ReplaySource(game, events, media, viewer ?? { kind: 'god' }, speed, at, file);
      } else if (path.startsWith('/replay/')) {
        void refreshRoom(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])).catch(() => undefined);
        const gameId = decodeURIComponent(path.slice('/replay/'.length));
        const file = await api<ReplayFile>(`/replays/${encodeURIComponent(gameId)}`, { signal: controller.signal });
        const board = BOARDS.find((entry) => entry.id === file.config.boardId);
        if (!board) throw new Error('这个回放使用了当前版本未知的板子。');
        const game: PublicGameInfo = {
          gameId, board, rules: file.config.rules, presentation: file.config.presentation,
          seats: file.config.seats.map(({ brain, ...seat }) => ({ ...seat, brainKind: brain.kind })),
          status: file.result ? 'finished' : 'aborted',
          humanSeats: file.config.seats.filter((seat) => seat.brain.kind === 'human').map((seat) => seat.seat),
        };
        source = new ReplaySource(game, file.events, file.media, viewer ?? { kind: 'god' }, values.has('speed') ? speed : game.presentation.speed, at, file);
      } else {
        const guest = useRoom.getState().session?.host === false;
        let room = useRoom.getState().room;
        if (guest || !viewer) room = await refreshRoom(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]))
          .catch((error: unknown) => { if (guest) throw error; return room; });
        if (controller.signal.aborted) return;
        if (guest) {
          const credential = useRoom.getState().credential;
          if (!room || !(room.status === 'playing' || room.gameId) || (!credential && !room.allowSpectators)) {
            window.location.replace('#/join');
            return;
          }
          const allowed = roomView(credential, 'audience');
          source = new LiveSource(allowed);
        } else {
          const current = viewer || room?.status === 'playing' ? undefined
            : await api<{ game: PublicGameInfo | null }>('/games/current', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
              .then(({ game }) => game, () => undefined);
          source = new LiveSource(viewer ?? (room?.status === 'playing' ? roomView(useRoom.getState().credential, 'god') : resolveDefaultView(current)));
        }
      }
      if (controller.signal.aborted) return;
      mixer = new Mixer(demo);
      source.start();
      setSession({ source, mixer });
    }
    void boot().catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => {
      controller.abort();
      source?.dispose();
      mixer?.dispose();
    };
  }, [path, search, demo]);

  if (error) return <TableStatus title="未能打开牌桌" detail={error} />;
  if (!session) return <TableStatus title={demo ? '正在布置演示牌桌' : '正在准备牌桌'} detail={demo ? progress : undefined} loading />;
  return <Table {...session} demo={demo} initialClean={params.get('clean') === '1'} initialHighlights={params.get('highlights') === '1'} />;
}
