import { getPersona, type PublicDeathCause, type PublicSeatInfo } from '@ww/shared';
import { BadgeCheck, Crosshair, Droplet, Hand, Moon, ShieldOff, Sparkles, Vote, X } from 'lucide-react';
import clsx from 'clsx';
import { memo, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { candidatesFor, useTable } from '../store/table';
import { Avatar, Badge, RoleMark } from './Pieces';
import { deathLabels } from './labels';
import './seats.css';

const deathIcons = { night: Moon, exile: Vote, shot: Crosshair, explode: Sparkles };

function DeathMark({ cause }: { cause: PublicDeathCause }) {
  const Icon = deathIcons[cause];
  return <span className="death-mark" title={deathLabels[cause]}><Icon size={15} />出局</span>;
}

const SeatCard = memo(function SeatCard({ config, showControls }: { config: PublicSeatInfo; showControls: boolean }) {
  const seat = config.seat;
  const state = useTable(useShallow(({ table, scene, thinking, pending, selected, viewer }) => {
    const player = table.seats[seat - 1];
    const vote = scene?.event.type === 'vote' ? scene.event.ballots.find((item) => item.seat === seat) : undefined;
    return {
      role: player?.role, alive: player?.alive ?? true, cause: player?.death?.cause, sheriff: player?.isSheriff,
      candidate: player?.candidate, canVote: player?.canVote, idiot: player?.idiotRevealed,
      speaking: (scene?.event.type === 'speech' || scene?.event.type === 'wolf_chat') && scene.event.seat === seat
        && (scene.event.type === 'wolf_chat' || table.speaker === seat),
      thinking: thinking.includes(seat),
      selectable: showControls && candidatesFor(pending?.request).includes(seat), selected: selected === seat,
      voteTarget: vote?.target, mine: viewer.kind === 'seat' && viewer.seat === seat,
    };
  }));
  const title = config.brainKind === 'human' ? '旅人' : getPersona(config.personaId)?.title ?? '';
  const seatClass = clsx('seat-card', {
    'is-speaking': state.speaking, 'is-thinking': state.thinking, 'is-dead': !state.alive, 'is-selected': state.selected, 'is-mine': state.mine,
  });
  const content = <>
    <span className="seat-number">{String(seat).padStart(2, '0')}</span>
    <span className="seat-avatar"><Avatar seat={config} />
      {state.role && <RoleMark role={state.role} />}
      {state.sheriff && <span className="sheriff-mark" title="警长"><BadgeCheck size={18} /></span>}
    </span>
    <span className="seat-body"><span className="seat-name">{config.name}</span><span className="seat-title">{title}</span>
      <Badge label={config.modelLabel} color={config.modelColor} /></span>
    <span className="seat-signals">
      {state.candidate === 'running' && <span title="上警中"><Hand size={18} /></span>}
      {state.candidate === 'withdrawn' && <span title="已退水"><Droplet size={16} /><X size={10} /></span>}
      {state.idiot && <span title="白痴已翻牌"><Sparkles size={16} /></span>}
      {state.canVote === false && state.alive && <span title="无票权"><ShieldOff size={17} /></span>}
    </span>
    {state.thinking && <span className="thinking-dots" aria-label="思考中"><i /><i /><i /></span>}
    {state.speaking && <span className="seat-wave" aria-label="发言中"><i /><i /><i /><i /><i /></span>}
    {state.cause && <DeathMark cause={state.cause} />}
    {state.voteTarget !== undefined && <span className="seat-vote">{state.voteTarget === null ? '弃票' : `→ ${state.voteTarget}号`}</span>}
  </>;
  const id = `seat-${seat}`;
  return state.selectable
    ? <button type="button" id={id} className={clsx(seatClass, 'is-selectable')} aria-pressed={state.selected}
        aria-label={`选择 ${seat} 号 ${config.name}`} onClick={() => useTable.setState({ selected: seat })}>{content}</button>
    : <div id={id} className={seatClass}>{content}</div>;
});

export const Seats = memo(function Seats({ seats, clean }: { seats: PublicSeatInfo[]; clean: boolean }) {
  const split = Math.ceil(seats.length / 2);
  return <>{[seats.slice(0, split), seats.slice(split)].map((side, index) => <aside
    className={clsx('seat-rail', index === 0 ? 'rail-left' : 'rail-right')} aria-label={index === 0 ? '左侧座位' : '右侧座位'}
    style={{ '--count': side.length, '--max-count': split } as CSSProperties} key={index}>
    {side.map((seat) => <SeatCard key={seat.seat} config={seat} showControls={!clean} />)}
  </aside>)}</>;
});
