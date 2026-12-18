import { Hand } from 'lucide-react';
import { motion } from 'motion/react';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function SheriffSignupScene({ event, game, scene }: SceneProps<'sheriff_signup'>) {
  return <div className="procession-scene"><SceneTitle title={event.candidates.length ? '警上名单' : '无人上警'} titleBefore={<Hand size={20} />}
    detail={event.candidates.length ? `${event.candidates.length} 位候选人` : undefined} />
    <div className="procession">{event.candidates.map((seat, index) => <motion.div key={seat}
      initial={scene.animate ? { y: 22, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }}
      transition={{ delay: scene.animate ? .07 * index : 0, duration: .32 }}><Person game={game} seat={seat} raised /></motion.div>)}</div>
  </div>;
}
