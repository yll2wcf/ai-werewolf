import { FlaskConical, HeartPulse, Skull } from 'lucide-react';
import { NightSteps } from './NightStep';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function WitchActScene({ event, game }: SceneProps<'witch_act'>) {
  const target = event.saved ?? event.poisoned;
  const Icon = event.saved != null ? HeartPulse : event.poisoned != null ? Skull : FlaskConical;
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="witch" />
    <SceneTitle title={event.saved != null ? '女巫使用解药' : event.poisoned != null ? '女巫使用毒药' : '女巫未用药'} />
    <div className="action-row witch-row"><Icon size={72} strokeWidth={1.2} />{target != null && <Person game={game} seat={target} />}</div>
  </div>;
}
