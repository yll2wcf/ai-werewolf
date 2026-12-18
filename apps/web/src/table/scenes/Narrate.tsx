import { useTable } from '../../store/table';
import { Avatar, Wave } from '../Pieces';
import { NightSteps } from './NightStep';
import type { SceneProps } from './types';

export function NarrateScene({ event, game }: SceneProps<'narrate'>) {
  const step = useTable((state) => state.table.nightStep);
  const speaking = useTable((state) => !state.playback.paused);
  return <div className="narrator-scene">
    {step && <NightSteps roles={game.board.roles} active={step} />}
    <div className="narrator-photo"><Avatar judge /></div>
    <div className="scene-kicker"><span>法官</span></div>
    <blockquote className="narrator-text">“{event.text}”</blockquote>
    <Wave active={speaking} />
  </div>;
}
