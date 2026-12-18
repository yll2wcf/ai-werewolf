import { BOARDS, EDGE_VOICES, PERSONAS, ROLES, type MetaResponse, type ProvidersResponse, type PublicGameInfo } from '@ww/shared';
import { AudioLines, BookOpen, CirclePlay, Clapperboard, Cpu, MoonStar, Router, Swords, Trophy, WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../app/api';
import { refreshRoom, useRoom } from '../room/store';
import { Brand, Button } from '../ui/Controls';
import { Setup } from './Setup';
import { ModelLibrary } from './ModelLibrary';
import { ReplayLibrary } from './ReplayLibrary';
import { Ladder } from './Ladder';
import './lobby.css';

const fallbackMeta: MetaResponse = { boards: BOARDS, personas: PERSONAS, roles: ROLES, voices: EDGE_VOICES, ttsAvailable: false, version: '' };
const tabs = [
  { id: 'setup', name: '开局', icon: Swords }, { id: 'models', name: '模型库', icon: Cpu },
  { id: 'replays', name: '回放', icon: BookOpen }, { id: 'ladder', name: '天梯', icon: Trophy },
] as const;

export function Lobby({ tab, params }: { tab: string; params: URLSearchParams }) {
  const activeTab = tabs.find((item) => item.id === tab)?.id ?? 'setup';
  const [meta, setMeta] = useState(fallbackMeta);
  const [online, setOnline] = useState<boolean | null>(null);
  const [providers, setProviders] = useState<ProvidersResponse>([]);
  const [current, setCurrent] = useState<PublicGameInfo | null>(null);
  const room = useRoom((state) => state.room);
  const [retry, setRetry] = useState(0);
  const refreshProviders = useCallback(async () => setProviders(await api<ProvidersResponse>('/providers')), []);

  useEffect(() => {
    let mounted = true;
    const controller = new AbortController();
    void refreshRoom(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])).catch(() => undefined);
    void Promise.allSettled([
      api<MetaResponse>('/meta'), api<ProvidersResponse>('/providers'), api<{ game: PublicGameInfo | null }>('/games/current'),
    ]).then(([metaResult, profiles, game]) => {
      if (!mounted) return;
      setOnline(metaResult.status === 'fulfilled');
      if (metaResult.status === 'fulfilled') setMeta(metaResult.value);
      if (profiles.status === 'fulfilled') setProviders(profiles.value);
      if (game.status === 'fulfilled') setCurrent(game.value.game);
    });
    return () => { mounted = false; controller.abort(); };
  }, [retry]);

  const demoHref = '#/table?demo=1';
  return <main className="lobby">
    <div className="lobby-art" aria-hidden />
    <header className="lobby-header">
      <Brand />
      <nav aria-label="大厅导航">{tabs.map(({ id, name, icon: Icon }) =>
        <a key={id} className={activeTab === id ? 'active' : ''} aria-current={activeTab === id ? 'page' : undefined}
          href={id === 'setup' ? '#/' : `#/?tab=${id}`}><Icon size={17} />{name}</a>)}</nav>
      <a className="button lobby-demo" href={demoHref}><Clapperboard size={17} />演示模式</a>
    </header>
    {activeTab === 'setup' && <section className="lobby-hero">
      <div className="hero-type">
        <p className="eyebrow"><MoonStar size={18} /> AI 狼人杀</p>
        <h1>月夜议会</h1>
        <p className="hero-subtitle">月下入席，听见谎言背后的心声。</p>
        <div className="hero-actions">
          <a className="button primary" href="#/?setup=1" onClick={(event) => {
            event.preventDefault(); document.getElementById('setup')?.scrollIntoView({ behavior: 'smooth' });
          }}><Swords size={18} />配置对局</a>
          <a className="button" href={demoHref}><CirclePlay size={18} />观看演示</a>
        </div>
      </div>
    </section>}
    <div className="lobby-content" id="setup">
      {online === false && <div className="lobby-status panel"><WifiOff size={18} />
        <span>服务端未连接。你可以配置座位，或直接观看演示。</span>
        <Button onClick={() => { setOnline(null); setRetry((value) => value + 1); }}>重新连接</Button>
      </div>}
      {current?.status === 'running' && <div className="lobby-status panel"><AudioLines size={18} />
        <span>对局进行中 · {current.board.name}</span><a className="button" href="#/table">进入观战</a>
      </div>}
      {room && <div className="lobby-status panel"><Router size={18} />
        <span>联机房间开放中</span><a className="button" href="#/room">进入房间</a>
      </div>}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={activeTab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: .18 }}>
          {activeTab === 'setup' && <Setup meta={meta} providers={providers} online={online} current={current} again={params.get('again') === '1'} />}
          {activeTab === 'models' && <ModelLibrary providers={providers} refresh={refreshProviders} online={online} />}
          {activeTab === 'replays' && <ReplayLibrary />}
          {activeTab === 'ladder' && <Ladder />}
        </motion.div>
      </AnimatePresence>
    </div>
  </main>;
}
