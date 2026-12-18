import type { RoomSeat } from '@ww/shared';
import { Circle, CircleCheck, UserRound, UserRoundPlus, UserRoundX } from 'lucide-react';
import { Badge } from '../table/Pieces';
import { Button } from '../ui/Controls';

export function RoomSeats({ seats, selected, own, busy, onSelect, onClaim, onKick }: {
  seats: RoomSeat[]; selected?: number | null; own?: number; busy: boolean;
  onSelect?: (seat: number) => void; onClaim?: (seat: number) => void; onKick?: (seat: number) => void;
}) {
  return <div className="room-seats" aria-label="座位表">{seats.map((seat) => {
    const human = seat.brainKind === 'human';
    const waiting = human && !seat.claimed;
    const content = <>
      <img className="room-seat-avatar" src={seat.avatar} alt="" />
      <div className="room-seat-info">
        <span className="room-seat-num">{seat.seat} 号座位{own === seat.seat && ' · 你'}</span>
        <strong title={seat.name}>{seat.name}</strong>
        {human ? <span className="room-seat-state" data-online={seat.online}>
          {waiting ? <><UserRound size={13} />等待入座</> : seat.online ? <><CircleCheck size={13} />在线</> : <><Circle size={13} />离线</>}
        </span> : <Badge label={seat.modelLabel} color={seat.modelColor} />}
      </div>
    </>;
    return waiting && onSelect
      ? <button type="button" key={seat.seat} className="panel room-seat" data-waiting aria-pressed={selected === seat.seat}
        aria-label={`选择 ${seat.seat} 号座位`} disabled={busy} onClick={() => onSelect(seat.seat)}>{content}</button>
      : <article key={seat.seat} className="panel room-seat" data-waiting={waiting}>{content}
        {waiting && onClaim && <Button disabled={busy} onClick={() => onClaim(seat.seat)}><UserRoundPlus size={14} />我来入座</Button>}
        {human && seat.claimed && onKick && <Button disabled={busy} aria-label={`请离 ${seat.seat} 号玩家`}
          onClick={() => onKick(seat.seat)}><UserRoundX size={14} />请离</Button>}
      </article>;
  })}</div>;
}
