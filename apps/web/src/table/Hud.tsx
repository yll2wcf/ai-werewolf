import { ROLES, type Highlight, type PublicGameInfo, type ViewerSpec } from '@ww/shared';
import { AudioLines, BookOpen, ChevronDown, ChevronUp, CircleHelp, DoorOpen, Eye, EyeOff, Film, Gauge, Maximize, Minimize, MoonStar, Pause, PawPrint, Play, Shield, SkipForward, Sprout, Sun, Volume2, VolumeX } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useMemo, type CSSProperties } from 'react';
import { viewValue } from '../app/router';
import { setVolume, useMix } from '../audio/mixer';
import { speedValue, type Control } from '../sources/source';
import { useTable } from '../store/table';
import { Brand, Button, Field, Select, Toggle } from '../ui/Controls';
import { setCommentaryPreference, useCommentaryPreference } from './commentaryPreference';
import { markPosition } from './highlightModel';
import { phaseLabels } from './labels';

export type DrawerName = 'log' | 'thoughts' | 'volume' | 'help' | 'highlights';

function Count() {
  const viewer = useTable((state) => state.viewer.kind);
  const counts = useTable(useShallow((state) => {
    const alive = state.table.seats.filter((seat) => seat.alive);
    return {
      all: state.table.started ? alive.length : state.game?.seats.length ?? 0,
      wolf: alive.filter((seat) => seat.role && ROLES[seat.role].cls === 'wolf').length,
      god: alive.filter((seat) => seat.role && ROLES[seat.role].cls === 'god').length,
      villager: alive.filter((seat) => seat.role && ROLES[seat.role].cls === 'villager').length,
    };
  }));
  return <div className="camp-counts" aria-label="存活计数">{viewer === 'god' ?
    <><span className="count-wolf" title="狼人"><PawPrint />{counts.wolf}</span><span className="count-god" title="神职"><Shield />{counts.god}</span>
      <span className="count-common" title="平民"><Sprout />{counts.villager}</span></> : <span>存活 <b>{counts.all}</b> 人</span>}</div>;
}

export function Hud({ game, clean, replay, demo, guest, drawer, onDrawer, onView, onControl, onFullscreen, fullscreen }: {
  game: PublicGameInfo; clean: boolean; replay: boolean; demo: boolean; guest: boolean; drawer: DrawerName | null;
  onDrawer: (name: DrawerName) => void; onView: (viewer: ViewerSpec) => void;
  onControl: (command: Control) => void; onFullscreen: () => void; fullscreen: boolean;
}) {
  const { phase, day, viewer, playback } = useTable(useShallow((state) => ({
    phase: state.table.phase, day: state.table.day, viewer: state.viewer, playback: state.playback,
  })));
  const commentaryEnabled = useCommentaryPreference((state) => state.enabled);
  const muted = useMix((state) => state.muted);
  const dark = phase === 'setup' || phase === 'night';
  const NightIcon = dark ? MoonStar : Sun;
  const availableSeats = guest ? (viewer.kind === 'seat' ? [viewer.seat] : [])
    : replay ? game.seats.map((seat) => seat.seat) : game.humanSeats;
  const controllable = replay || game.status === 'running';
  return <header className="table-hud">
    <div className="hud-brand">
      {clean || guest ? <span className="brand brand-small"><img src="/assets/ui/emblem.png" alt="" /><strong>月夜议会</strong></span> : <Brand small />}
      <div className="hud-board"><strong>{game.board.name}</strong><span>{demo ? '演示模式' : replay ? '对局回放' : '现场对局'}</span></div>
    </div>
    <div className="hud-round"><NightIcon size={28} strokeWidth={1.45} /><span>{day ? `第 ${day} ${dark ? '夜' : '天'}` : '开局'}</span><b>{phaseLabels[phase]}</b></div>
    <div className="hud-right"><Count />
      {!clean && <div className="hud-controls">
        <Select aria-label="切换视角" value={viewValue(viewer)} onChange={(event) => {
          const value = event.target.value;
          onView(value === 'god' || value === 'audience' ? { kind: value } : { kind: 'seat', seat: Number(value.slice(5)) });
        }}>
          {!guest && <option value="god">上帝视角</option>}{(!guest || viewer.kind === 'audience') && <option value="audience">悬念视角</option>}
          {availableSeats.map((seat) => <option value={`seat:${seat}`} key={seat}>{seat} 号视角</option>)}
        </Select>
        {!guest && <><Button className="icon-button" aria-label={playback.paused ? '继续' : '暂停'} title={playback.paused ? '继续 · 空格' : '暂停 · 空格'}
          disabled={!controllable} onClick={() => onControl({ t: 'control', action: playback.paused ? 'resume' : 'pause' })}>{playback.paused ? <Play /> : <Pause />}</Button>
        <Button className="icon-button" aria-label="跳过" title="跳过 · →" disabled={!controllable} onClick={() => onControl({ t: 'control', action: 'skip' })}><SkipForward /></Button>
        <div className="speed-control"><button type="button" aria-label="减慢速度" title="减速 · ↓" disabled={!controllable}
          onClick={() => onControl({ t: 'control', action: 'speed', value: speedValue(playback.speed - .25) })}><ChevronDown /></button>
          <span title="演出速度"><Gauge size={13} />{playback.speed}×</span>
          <button type="button" aria-label="加快速度" title="加速 · ↑" disabled={!controllable}
            onClick={() => onControl({ t: 'control', action: 'speed', value: speedValue(playback.speed + .25) })}><ChevronUp /></button></div></>}
        {viewer.kind !== 'seat' && !demo && <Button className="icon-button" aria-label="解说" aria-pressed={commentaryEnabled}
          title={commentaryEnabled ? '关闭解说' : '开启解说'} onClick={() => setCommentaryPreference(!commentaryEnabled)}><AudioLines /></Button>}
        {replay && <Button className="icon-button" aria-label="名场面" aria-pressed={drawer === 'highlights'}
          title="名场面 · K" onClick={() => onDrawer('highlights')}><Film /></Button>}
        <Button className="icon-button" aria-label="音量" aria-pressed={drawer === 'volume'} onClick={() => onDrawer('volume')} title="音量 · M 静音">{muted ? <VolumeX /> : <Volume2 />}</Button>
        <Button className="icon-button" aria-label="对局日志" aria-pressed={drawer === 'log'} onClick={() => onDrawer('log')} title="日志 · L"><BookOpen /></Button>
        <Button className="icon-button" aria-label={fullscreen ? '退出全屏' : '全屏'} title="全屏 · F" onClick={onFullscreen}>{fullscreen ? <Minimize /> : <Maximize />}</Button>
        <a className="button icon-button" title={guest ? '返回入座页' : '返回大厅'} aria-label={guest ? '返回入座页' : '返回大厅'} href={guest ? '#/join' : '#/'}><DoorOpen size={18} /></a>
      </div>}
    </div>
  </header>;
}

export function VolumeControls({ demo, mixerUnlock }: { demo: boolean; mixerUnlock: () => void }) {
  const { master, voice, ambient, effects, muted, unlocked, demoSpeech } = useMix(useShallow((state) => state));
  const channels = [
    ['master', '总音量', master], ['voice', '语音', voice], ['ambient', '氛围', ambient], ['effects', '音效', effects],
  ] as const;
  return <div className="volume-fields">
    {!unlocked && <Button onClick={mixerUnlock}><Volume2 size={17} />启用音频</Button>}
    {channels.map(([key, name, value]) => <Field label={`${name} · ${Math.round(value * 100)}%`} key={key}>
      <input type="range" min="0" max="1" step=".01" value={value} onChange={(event) => setVolume({ [key]: Number(event.target.value) })} />
    </Field>)}
    <Toggle checked={muted} onChange={(value) => setVolume({ muted: value })}>静音</Toggle>
    {demo && 'speechSynthesis' in window && <Toggle checked={demoSpeech} onChange={(value) => {
      setVolume({ demoSpeech: value }); if (value) mixerUnlock();
    }}>使用浏览器朗读演示台词</Toggle>}
  </div>;
}

export function FooterTools({ onDrawer, onClean }: { onDrawer: (name: DrawerName) => void; onClean: () => void }) {
  const god = useTable((state) => state.viewer.kind === 'god');
  return <div className="footer-tools">
    {god && <Button onClick={() => onDrawer('thoughts')}><Eye size={17} />内心独白</Button>}
    <Button className="icon-button" title="快捷键" aria-label="快捷键" onClick={() => onDrawer('help')}><CircleHelp /></Button>
    <Button className="icon-button" title="隐藏控制栏 · H" aria-label="隐藏控制栏" onClick={onClean}><EyeOff /></Button>
  </div>;
}

export function ReplayRail({ source, highlights, onHighlight }: {
  source: import('../sources/ReplaySource').ReplaySource; highlights: readonly Highlight[]; onHighlight: (highlight: Highlight) => void;
}) {
  const current = useTable((state) => state.table.seq);
  const events = source.timeline;
  const index = Math.max(0, events.findIndex((event) => event.seq === current));
  const marks = events.flatMap((event, index) => event.type === 'phase' && event.phase === 'night' ? [{ day: event.day, index }] : []);
  const max = Math.max(1, events.length - 1);
  const dots = useMemo(() => {
    const points = highlights.flatMap((highlight) => {
      const position = markPosition(events, highlight);
      return position ? [{ ...position, highlight }] : [];
    }).sort((a, b) => a.percent - b.percent || b.highlight.score - a.highlight.score);
    const lanes: number[] = [];
    return points.map((point) => {
      const available = lanes.findIndex((last) => point.percent - last >= 1.8);
      const lane = available < 0 ? lanes.length : available;
      lanes[lane] = point.percent;
      return { ...point, lane };
    });
  }, [events, highlights]);
  return <div className="panel replay-rail" style={{ '--dot-lanes': Math.max(1, ...dots.map(({ lane }) => lane + 1)) } as CSSProperties}>
    <span>事件 {events[index]?.seq ?? '—'} / {events.at(-1)?.seq ?? '—'}</span>
    <div className="seek-track">
      <input type="range" aria-label="回放进度" min={0} max={max} step={1} value={index}
        style={{ '--progress': `${index / max * 100}%` } as CSSProperties}
        onChange={(event) => {
          const item = events[Number(event.target.value)];
          if (item) source.seek(item.seq);
        }} />
      <div className="highlight-track">{dots.map(({ percent, highlight, lane }) =>
        <button key={highlight.id} className="highlight-point" data-strong={highlight.score >= 4} type="button"
          title={highlight.title} aria-label={`播放名场面 · ${highlight.title}`}
          style={{ left: `${percent}%`, '--dot-lane': lane } as CSSProperties} onClick={() => onHighlight(highlight)} />)}</div>
      {marks.map((mark) => <button key={mark.index} type="button" title={`跳到第 ${mark.day} 夜`} style={{ left: `${mark.index / max * 100}%` }}
        onClick={() => source.seek(events[mark.index].seq)}>{mark.day}</button>)}
    </div>
  </div>;
}
