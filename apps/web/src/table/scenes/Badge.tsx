import { BadgeCheck, ShieldX } from 'lucide-react';
import { motion } from 'motion/react';
import { AvatarMove, Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function BadgeScene({ event, game, scene }: SceneProps<'badge'>) {
  return <div className="procession-scene"><SceneTitle title={event.to == null ? '警徽撕毁' : '警徽移交'} titleBefore={<BadgeCheck size={23} />} />
    <div className="action-row badge-row"><Person game={game} seat={event.from} />
      {event.to == null ? <motion.span initial={scene.animate ? { rotate: 0, scale: .5 } : false} animate={{ rotate: -12, scale: 1 }}>
        <ShieldX size={73} /></motion.span> : <><BadgeCheck size={66} /><Person game={game} seat={event.to} /></>}
    </div>{event.to != null && <AvatarMove seat={event.to} enabled={scene.animate} />}
  </div>;
}
