import { BookOpen, CircleHelp, Eye, Volume2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEventType, PublicGameInfo } from '@ww/shared';
import { useTable } from '../store/table';
import { Button, Select } from '../ui/Controls';
import { VolumeControls, type DrawerName } from './Hud';
import { eventLabels, eventText } from './labels';
import { Avatar } from './Pieces';

const drawerInfo = {
  log: { title: '对局日志', icon: BookOpen }, thoughts: { title: '内心独白', icon: Eye },
  volume: { title: '音量', icon: Volume2 }, help: { title: '快捷键', icon: CircleHelp },
};

function Log() {
  const events = useTable((state) => state.events);
  const commentary = useTable((state) => state.commentaryLog);
  const [type, setType] = useState<GameEventType | 'commentary' | ''>('');
  const scroll = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => [
    ...events.map((event) => ({
      seq: event.seq, key: `event-${event.seq}`, day: event.day, kind: event.type, label: eventLabels[event.type], text: eventText(event),
    })),
    ...commentary.map(({ line }) => ({
      seq: line.afterSeq, key: `commentary-${line.id}`, day: line.cue.day, kind: 'commentary', label: '解说', text: line.text,
    })),
  ].sort((a, b) => a.seq - b.seq), [events, commentary]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [entries.length, type]);
  const filtered = type ? entries.filter((entry) => entry.kind === type) : entries;
  return <>
    <Select aria-label="筛选事件类型" value={type} onChange={(event) => setType(event.target.value as typeof type)}>
      <option value="">全部事件</option>
      {(Object.keys(eventLabels) as GameEventType[]).filter((kind) => events.some((event) => event.type === kind)).map((kind) =>
        <option key={kind} value={kind}>{eventLabels[kind]}</option>)}
      {!!commentary.length && <option value="commentary">解说</option>}
    </Select>
    <div ref={scroll} className="drawer-scroll" aria-label="可见事件">
      {!filtered.length && <p className="muted">暂无事件。</p>}
      {filtered.map((entry) => <div className="log-entry" key={entry.key}><small>#{entry.seq} · {entry.day ? `第 ${entry.day} 天 · ` : ''}{entry.label}</small>
        <p>{entry.text}</p></div>)}
    </div>
  </>;
}

function Thoughts({ game }: { game: PublicGameInfo }) {
  const thoughts = useTable((state) => state.thoughts);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [thoughts.length]);
  return <div ref={scroll} className="drawer-scroll">{thoughts.length ? thoughts.map((item) => {
    const config = game.seats.find((seat) => seat.seat === item.seat);
    return <div className="thought-entry" key={item.seq}><Avatar seat={config} /><div><h3>{item.seat} 号 · {config?.name}</h3><p>{item.text}</p></div></div>;
  }) : <p className="muted">尚无内心独白。</p>}</div>;
}

export function Drawer({ name, game, demo, guest, replay, onClose, unlock }: {
  name: Exclude<DrawerName, 'highlights'>; game: PublicGameInfo; demo: boolean; guest: boolean; replay: boolean; onClose: () => void; unlock: () => void;
}) {
  const { title, icon: Icon } = drawerInfo[name];
  return <motion.aside className={`panel drawer drawer-${name}`} aria-label={title}
    initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0 }} transition={{ duration: .19 }}>
    <header><h2><Icon size={21} />{title}</h2><Button className="icon-button" aria-label={`关闭${title}`} onClick={onClose}><X /></Button></header>
    {name === 'log' && <Log />}
    {name === 'thoughts' && <Thoughts game={game} />}
    {name === 'volume' && <VolumeControls demo={demo && !game.presentation.tts} mixerUnlock={unlock} />}
    {name === 'help' && <dl className="shortcuts">
      {[...(guest ? [] : [['空格', '暂停 / 继续'], ['→', '跳过'], ['↑ / ↓', '调速'], ['G', '切换观战视角']]),
        ...(replay ? [['K', '名场面'], ['[ / ]', '上一个 / 下一个片段']] : []),
        ['L', '日志'], ['M', '静音'], ['F', '全屏'], ['H', '隐藏 / 显示控制栏']].map(([key, value]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{value}</dd></div>)}
    </dl>}
  </motion.aside>;
}
