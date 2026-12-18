import { ROLES, type Highlight, type PublicGameInfo, type ViewerSpec } from '@ww/shared';
import { Clapperboard, DoorOpen, Eye, LoaderCircle, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { updateHashParam, viewValue } from '../app/router';
import { setVolume, useMix, type Mixer } from '../audio/mixer';
import { useRoom } from '../room/store';
import { ReplaySource } from '../sources/ReplaySource';
import { speedValue, type Control, type EventSource } from '../sources/source';
import { useTable } from '../store/table';
import { Button } from '../ui/Controls';
import { toast } from '../ui/toast';
import { Backdrop } from './Backdrop';
import { CommentaryBar } from './CommentaryBar';
import { DecisionPanel } from './DecisionPanel';
import { Drawer } from './Drawers';
import { HighlightsDrawer } from './Highlights';
import { highlightView, markPosition, visibleHighlights } from './highlightModel';
import { FooterTools, Hud, ReplayRail, type DrawerName } from './Hud';
import { PrivateInfo } from './PrivateInfo';
import { RoleCard } from './Pieces';
import { SceneHost } from './SceneHost';
import { Seats } from './Seats';
import { Emblem, SceneTitle } from './scenes/Shared';
import './table.css';
import './director.css';

export function TableStatus({ title, detail, loading = false }: { title: string; detail?: string; loading?: boolean }) {
  const guest = useRoom((state) => state.session?.host === false);
  return <main className="table-window"><Backdrop night /><div className="panel table-status">
    <Emblem /><h1>{title}</h1>{detail && <p>{detail}</p>}
    {loading ? <LoaderCircle className="loading-spinner" /> : <div>
      <a className="button" href={guest ? '#/join' : '#/'}><DoorOpen size={18} />{guest ? '返回房间' : '返回大厅'}</a>
      {!guest && <a className="button primary" href="#/table?demo=1"><Clapperboard size={18} />进入演示</a>}
    </div>}
  </div></main>;
}

function LiveDeal() {
  const deal = useTable((state) => state.receivedDeal);
  useEffect(() => {
    if (!deal) return;
    // 发牌事件可以零时长送达，身份翻牌叠加在牌桌上以免拖延服务端时间线。
    const timer = setTimeout(() => useTable.setState({ receivedDeal: null }), 1800);
    return () => clearTimeout(timer);
  }, [deal]);
  return <AnimatePresence>{deal && <motion.div className="panel live-deal" key={deal.seq} initial={{ opacity: 0, scale: .94 }}
    animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .94 }}>
    <SceneTitle title="你的身份是……" titleBefore={`${deal.seat} 号座位`} />
    <div className="hero-role-card"><RoleCard role={deal.role} delay={0} /></div><p className="role-caption">{ROLES[deal.role].name}</p>
  </motion.div>}</AnimatePresence>;
}

function scaleToFit() { return Math.min(window.innerWidth / 1920, window.innerHeight / 1080); }

export function Table({ source, mixer, demo, initialClean, initialHighlights }: {
  source: EventSource; mixer: Mixer; demo: boolean; initialClean: boolean; initialHighlights: boolean;
}) {
  const [scale, setScale] = useState(scaleToFit);
  const [clean, setClean] = useState(initialClean);
  const [drawer, setDrawer] = useState<DrawerName | null>(initialHighlights && source instanceof ReplaySource ? 'highlights' : null);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const game = useTable((state) => state.game);
  const demoVoiced = game?.presentation.tts; // 演示局有没有配上人声（对局信息还没到时是 undefined）
  const viewer = useTable((state) => state.viewer);
  const pending = useTable((state) => state.pending);
  const connection = useTable((state) => state.connection);
  const phase = useTable((state) => state.table.phase);
  const blocked = useMix((state) => state.blocked);
  const unlocked = useMix((state) => state.unlocked);
  const muted = useMix((state) => state.muted);
  const replay = source instanceof ReplaySource;
  const guest = useRoom((state) => state.session?.host === false);
  const room = useRoom((state) => state.room);
  const events = useTable((state) => state.events);
  const viewForHighlights = highlightView(viewer);
  const highlightEvents = replay ? source.events : phase === 'over' ? events : null;
  const highlights = useMemo(() => highlightEvents ? visibleHighlights(highlightEvents, viewForHighlights) : [],
    [highlightEvents, viewForHighlights]);

  useEffect(() => {
    const resize = () => setScale(scaleToFit());
    const syncFullscreen = () => setFullscreen(!!document.fullscreenElement);
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => {
      window.removeEventListener('resize', resize);
      document.removeEventListener('fullscreenchange', syncFullscreen);
    };
  }, []);
  useEffect(() => {
    setDrawer((current) => current === 'highlights' && replay ? current : null);
  }, [viewer.kind, game?.gameId, replay]);

  function toggleDrawer(name: DrawerName) {
    setDrawer((current) => current === name ? null : name);
  }

  function control(command: Control) {
    if (guest) return;
    if (command.action === 'skip') mixer.skip();
    source.control(command);
  }

  function jump(highlight: Highlight) {
    if (!replay) return;
    const target = markPosition(source.timeline, highlight);
    if (!target) return;
    mixer.skip();
    source.seek(target.seq);
    source.control({ t: 'control', action: 'resume' });
  }

  function stepHighlight(direction: -1 | 1) {
    if (!replay) return;
    const current = useTable.getState().table.seq;
    const points = highlights.flatMap((highlight) => {
      const target = markPosition(source.timeline, highlight);
      return target ? [{ highlight, seq: target.seq }] : [];
    }).sort((a, b) => a.seq - b.seq);
    const point = direction < 0 ? points.findLast(({ seq }) => seq < current) : points.find(({ seq }) => seq > current);
    if (point) jump(point.highlight);
  }

  function view(next: ViewerSpec) {
    if (guest) return;
    updateHashParam('view', viewValue(next));
    source.setView(next);
  }

  function full() {
    const target = document.querySelector<HTMLElement>('.table-window');
    const change = document.fullscreenElement ? document.exitFullscreen() : target?.requestFullscreen?.();
    if (!change) toast('当前浏览器未开启全屏功能。');
    else void change.catch(() => toast('当前浏览器无法切换全屏。'));
  }

  function toggleClean() {
    setClean((value) => {
      updateHashParam('clean', value ? '0' : '1');
      return !value;
    });
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const field = target?.closest('input, textarea, select, dialog, [contenteditable="true"]');
      // 拖过进度条后焦点会留在滑块上：方向键交给滑块逐事件微调，其余快捷键照常生效。
      const slider = field instanceof HTMLInputElement && field.type === 'range' && !event.key.startsWith('Arrow');
      if (event.altKey || event.ctrlKey || event.metaKey || (field && !slider)) return;
      if (guest && [' ', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'g'].includes(event.key.toLowerCase())) return;
      if (event.code === 'Space' && target?.closest('button, a')) return;
      const { viewer, playback } = useTable.getState();
      const controlAction = (action: 'pause' | 'resume' | 'skip') => control({ t: 'control', action });
      switch (event.key.toLowerCase()) {
        case ' ': controlAction(playback.paused ? 'resume' : 'pause'); break;
        case 'arrowright': controlAction('skip'); break;
        case 'arrowup': control({ t: 'control', action: 'speed', value: speedValue(playback.speed + .25) }); break;
        case 'arrowdown': control({ t: 'control', action: 'speed', value: speedValue(playback.speed - .25) }); break;
        case 'g': if (viewer.kind !== 'seat') view({ kind: viewer.kind === 'god' ? 'audience' : 'god' }); break;
        case 'k': if (replay && !clean) toggleDrawer('highlights'); break;
        case '[': if (replay) stepHighlight(-1); break;
        case ']': if (replay) stepHighlight(1); break;
        case 'l': if (!clean) toggleDrawer('log'); break;
        case 'm': setVolume({ muted: !useMix.getState().muted }); break;
        case 'f': full(); break;
        case 'h': toggleClean(); break;
        case 'escape': setDrawer(null); break;
        default: return;
      }
      event.preventDefault();
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  });

  // 没声音的时候要说明原因：干净画面不显示声音闸门；演示的人声由服务端合成，连不上时是无声的。
  useEffect(() => {
    if (blocked && clean) toast('浏览器拦截了自动播放，在画面上点一下就有声音。');
  }, [blocked, clean]);
  useEffect(() => {
    if (demo && demoVoiced === false && !initialClean && !useMix.getState().demoSpeech) {
      toast('这次演示没配上语音（服务端的语音合成连不上）。可以在「音量」里打开“使用浏览器朗读演示台词”，或者稍后重进。');
    }
  }, [demo, initialClean, demoVoiced]);

  if (!game) {
    if (connection === 'ready') return <TableStatus title="当前没有对局" detail={guest ? '请返回入座页，等待房主开始。' : '请在大厅开始新对局，或直接观看演示。'} />;
    if (connection === 'connecting') return <TableStatus title="正在连接议会" loading />;
    return <TableStatus title="正在重连对局" detail="服务端暂未连接，牌桌会自动重试。" />;
  }

  return <main className="table-window" data-clean={clean} data-guest={guest} data-night={phase === 'setup' || phase === 'night'}
    onPointerDownCapture={(event) => { if (!unlocked && (!blocked || clean) && event.isTrusted) void mixer.unlock(); }}>
    <Backdrop night={phase === 'setup' || phase === 'night'} />
    <div className="stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
      <Hud game={game} clean={clean} replay={replay} demo={demo} guest={guest} drawer={drawer} onDrawer={toggleDrawer}
        onView={view} onControl={control} onFullscreen={full} fullscreen={fullscreen} />
      <Seats seats={game.seats} clean={clean} />
      <SceneHost key={viewValue(viewer)} game={game} mixer={mixer} clean={clean} demo={demo}
        guest={guest} room={room} highlights={highlights} highlightView={viewForHighlights} onReplaySeek={replay ? jump : undefined} />
      <CommentaryBar key={viewValue(viewer)} mixer={mixer} placement="stage" />
      {!replay && viewer.kind === 'seat' && <LiveDeal key={viewer.seat} />}
      {connection === 'reconnecting' && <div className="connection-flag"><WifiOff size={18} />与服务端断开，正在重连</div>}
      {game.status === 'aborted' && !replay && <div className="connection-flag">对局已中止 · {guest ? '请返回入座页' : '请返回大厅开新局'}</div>}
      {!clean && <>
        {viewer.kind === 'seat' && <PrivateInfo key={viewer.seat} viewer={viewer} />}
        {replay && <ReplayRail source={source} highlights={highlights} onHighlight={jump} />}
        {!replay && viewer.kind !== 'seat' && <span className="view-indicator"><Eye size={18} />{viewer.kind === 'god' ? '上帝视角' : '悬念视角'}</span>}
        <FooterTools onDrawer={toggleDrawer} onClean={toggleClean} />
        {pending && viewer.kind === 'seat' && <DecisionPanel key={pending.request.id} game={game} pending={pending} source={source} />}
        <AnimatePresence key={viewValue(viewer)}>{drawer === 'highlights' ? replay && source.file && <HighlightsDrawer key="highlights" replay={source.file}
          game={game} view={viewForHighlights} highlights={highlights} onSeek={jump} onClose={() => setDrawer(null)} />
          : drawer && (drawer !== 'thoughts' || viewer.kind === 'god') && <Drawer name={drawer} key={`${drawer}-${viewValue(viewer)}`}
            game={game} demo={demo} guest={guest} replay={replay} onClose={() => setDrawer(null)} unlock={() => { void mixer.unlock(); }} />}</AnimatePresence>
      </>}
      {muted && !clean && <button type="button" className="connection-flag sound-flag"
        onClick={() => { setVolume({ muted: false }); void mixer.unlock(); }}><VolumeX size={18} />已静音 · 点这里或按 M 恢复声音</button>}
      {blocked && !clean && <div className="audio-gate">
        <div className="panel"><Volume2 size={32} /><h2>启用议会声音</h2><p>浏览器等待一次点击以播放音频。</p>
          <Button className="primary" onClick={() => { void mixer.unlock(); }}>点击进入</Button>
          {/* 只对这一次生效：不写进本机设置，否则以后每一局都没声音，还没有任何提示。 */}
          <Button onClick={() => useMix.setState({ muted: true, blocked: false })}>静音进入</Button>
        </div>
      </div>}
    </div>
  </main>;
}

export function resolveDefaultView(game?: PublicGameInfo | null): ViewerSpec {
  const seat = game?.humanSeats[0];
  return seat != null ? { kind: 'seat', seat } : { kind: 'god' };
}
