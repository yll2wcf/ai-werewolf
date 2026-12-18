import { Crosshair, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function HunterShotScene({ event, game, scene }: SceneProps<'hunter_shot'>) {
  return <div className="procession-scene">
    <SceneTitle title={event.target == null ? '猎人放弃开枪' : '猎人开枪'} titleBefore={<Crosshair size={22} />} />
    <div className="action-row gunshot-row"><Person game={game} seat={event.seat} />
      {event.target != null && <><motion.span className="gun-flash" initial={scene.animate ? { scale: .12, opacity: 0 } : false}
        animate={scene.animate ? { scale: [1, 1.55, .69], opacity: [1, 1, .7] } : { scale: 1, opacity: 1 }}
        transition={{ duration: .45 }}><Zap size={63} /></motion.span><Person game={game} seat={event.target} dead /></>}
    </div>
  </div>;
}
