import { AudioLines } from 'lucide-react';
import { speechLabels } from '../labels';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function TurnScene({ event, game }: SceneProps<'turn'>) {
  if (event.seat == null) return null;
  return <div className="procession-scene">
    <SceneTitle title={`请 ${event.seat} 号发言`} titleBefore={<><AudioLines size={19} />{event.context ? speechLabels[event.context] : '轮流发言'}</>} />
    <div className="action-row"><Person game={game} seat={event.seat} /></div>
  </div>;
}
