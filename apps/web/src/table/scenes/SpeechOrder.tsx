import { ArrowRight } from 'lucide-react';
import { numberSeat, speechLabels } from '../labels';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function SpeechOrderScene({ event }: SceneProps<'speech_order'>) {
  return <div className="procession-scene"><SceneTitle title="发言顺序" titleBefore={speechLabels[event.context]}
    detail={event.by === 'sheriff' ? (event.direction === 'asc' ? '警左 · 递增' : '警右 · 递减') : undefined} />
    <div className="panel order-chain">{event.order.map((seat, index) => <span key={seat}>{index > 0 && <ArrowRight size={16} />}{numberSeat(seat)}</span>)}</div>
  </div>;
}
