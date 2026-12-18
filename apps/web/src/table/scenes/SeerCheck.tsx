import { motion } from 'motion/react';
import { NightSteps } from './NightStep';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function SeerCheckScene({ event, game, scene }: SceneProps<'seer_check'>) {
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="seer" /><SceneTitle title="预言家查验" />
    <div className="action-row"><Person game={game} seat={event.target} />
      <motion.span className="seer-stamp" data-camp={event.result} initial={scene.animate ? { scale: 1.8, opacity: 0 } : false}
        animate={{ scale: 1, opacity: 1 }} transition={{ delay: scene.animate ? .23 : 0, duration: .23 }}>{event.result === 'wolf' ? '狼人' : '好人'}</motion.span></div>
  </div>;
}
