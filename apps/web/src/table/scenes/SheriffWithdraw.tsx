import { Hand } from 'lucide-react';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function SheriffWithdrawScene({ event, game }: SceneProps<'sheriff_withdraw'>) {
  return <div className="procession-scene"><SceneTitle title={`${event.seat} 号退水`} titleBefore={<Hand size={20} />} />
    <div className="action-row"><Person game={game} seat={event.seat} /></div></div>;
}
