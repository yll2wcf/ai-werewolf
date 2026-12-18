import { PawPrint } from 'lucide-react';
import { motion } from 'motion/react';
import { NightSteps } from './NightStep';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function WolfKillScene({ event, game, scene }: SceneProps<'wolf_kill'>) {
  return <div className="night-action">
    <NightSteps roles={game.board.roles} active="wolf" /><SceneTitle title={event.target == null ? '空刀' : '狼群锁定刀口'} />
    <div className="action-row claw-row">
      <PawPrint size={83} strokeWidth={1.15} />
      {event.target != null && <><motion.span className="claw-trail" initial={scene.animate ? { clipPath: 'inset(0 100% 0 0)' } : false}
        animate={{ clipPath: 'inset(0 0 0 0)' }} transition={{ duration: .36 }}><i /><i /><i /></motion.span>
        <Person game={game} seat={event.target} /></>}
    </div>
  </div>;
}
