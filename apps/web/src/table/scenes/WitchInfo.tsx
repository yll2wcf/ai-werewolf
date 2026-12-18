import { FlaskConical } from 'lucide-react';
import { NightSteps } from './NightStep';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function WitchInfoScene({ event, game }: SceneProps<'witch_info'>) {
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="witch" /><SceneTitle title={event.victim == null ? '今晚没有刀口' : '女巫得知刀口'} />
    <div className="action-row witch-row">{event.victim == null ? <FlaskConical size={72} /> : <Person game={game} seat={event.victim} />}</div>
  </div>;
}
