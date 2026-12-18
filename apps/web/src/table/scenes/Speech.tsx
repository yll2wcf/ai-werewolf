import { AudioLines, Quote } from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { useTable } from '../../store/table';
import { CommentaryBar } from '../CommentaryBar';
import { Avatar, Badge, Wave } from '../Pieces';
import { speechLabels } from '../labels';
import { splitLines } from './Shared';
import type { SceneProps } from './types';
import { useCueTime } from './useCueTime';

const Captions = memo(function Captions({ event, mixer, scene }: SceneProps<'speech'>) {
  const paused = useTable((state) => state.playback.paused);
  const ms = useCueTime(scene, mixer);
  const right = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const parts = useMemo(() => splitLines(event.text).map((part) => Array.from(part)), [event.text]);
  const tracks = scene.media.audioUrl ? scene.media.captions : undefined;
  const allChars = parts.reduce((total, part) => total + part.length, 0);
  const showAll = !scene.animate || (paused && !scene.media.audioUrl && ms < 1);
  const count = showAll ? allChars : Math.min(allChars, Math.ceil(ms / Math.max(20, (scene.media.durationMs - 350) / Math.max(1, allChars))));
  let typed = count;
  const activeTrack = tracks?.findIndex((part) => ms >= part.startMs && ms < part.endMs) ?? -1;
  const visibleTrack = tracks?.findLastIndex((part) => ms >= part.startMs) ?? -1;
  const lines = tracks?.length && !showAll ? tracks.slice(0, visibleTrack + 1).map((part, index) => ({
    text: part.text, active: index === (activeTrack < 0 ? visibleTrack : activeTrack),
  })) : parts.map((part, index) => {
    const shown = Math.max(0, Math.min(part.length, typed));
    typed -= part.length;
    return { text: part.slice(0, shown).join(''), active: shown > 0 && (typed <= 0 || index === parts.length - 1) };
  }).filter((line) => line.text);
  useEffect(() => {
    if (right.current && list.current) list.current.scrollTop = Math.max(0, right.current.offsetTop - list.current.offsetTop - 45);
  }, [lines.length]);
  return <div className="caption-scroll" ref={list} aria-label="发言字幕">
    {lines.length ? lines.map((line, index) => <p key={index} ref={index === lines.length - 1 ? right : undefined}
      className={line.active ? 'caption-active' : undefined}>{line.text}</p>) : <p className="caption-active">…</p>}
  </div>;
});

export function SpeechScene(props: SceneProps<'speech'>) {
  const { event, game } = props;
  const seat = game.seats.find((item) => item.seat === event.seat);
  const paused = useTable((state) => state.playback.paused);
  const thought = useTable((state) => {
    if (state.viewer.kind !== 'god') return;
    const previous = state.events.findLast((item) => item.type === 'speech' && item.seat === event.seat && item.seq < event.seq);
    return state.thoughts.findLast((item) => item.seat === event.seat && item.about === 'speech' && item.day === event.day &&
      item.seq < event.seq && item.seq > (previous?.seq ?? 0));
  });

  return <div className="speech-scene">
    <div className="speech-spotlight" aria-hidden />
    <div className="speech-intro">
      <div className="scene-kicker"><AudioLines size={19} />{speechLabels[event.context]}</div>
      <div className="speaker-photo"><Avatar seat={seat} /></div>
      <div className="speaker-name"><span>{String(event.seat).padStart(2, '0')}</span><h2>{seat?.name ?? `${event.seat} 号`}</h2></div>
      {seat && <Badge label={seat.modelLabel} color={seat.modelColor} />}
      <Wave active={!paused} />
    </div>
    <div className={thought ? 'speech-text-grid has-thought' : 'speech-text-grid'}>
      <div className="panel speech-caption"><Captions {...props} /></div>
      {thought && <aside className="panel speech-thought"><h3><Quote size={16} />内心独白</h3><p>{thought.text}</p></aside>}
      <CommentaryBar mixer={props.mixer} placement="speech" />
    </div>
  </div>;
}
