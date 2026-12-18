import { Shield } from 'lucide-react';
import { motion } from 'motion/react';
import { NightSteps } from './NightStep';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function GuardProtectScene({ event, game, scene }: SceneProps<'guard_protect'>) {
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="guard" /><SceneTitle title={event.target == null ? '守卫空守' : '守卫已布下庇护'} />
    <div className="action-row guard-row">{event.target != null && <Person game={game} seat={event.target} />}
      <motion.div className="guard-shield" initial={scene.animate ? { y: -42, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }}
        transition={{ duration: .44, ease: 'easeOut' }}><Shield size={event.target == null ? 83 : 57} strokeWidth={1.35} /></motion.div></div>
  </div>;
}
