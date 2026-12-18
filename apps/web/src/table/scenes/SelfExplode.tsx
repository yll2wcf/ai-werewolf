import { PawPrint } from 'lucide-react';
import { motion } from 'motion/react';
import { RoleCard } from '../Pieces';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function SelfExplodeScene({ event, scene }: SceneProps<'self_explode'>) {
  return <div className="reveal-scene explode-scene">
    <motion.div className="explosion" aria-hidden initial={scene.animate ? { scale: .3, opacity: .75 } : false}
      animate={{ scale: 1.18, opacity: .22 }} transition={{ duration: .85 }} />
    <SceneTitle title={`${event.seat} 号狼人自爆`} titleBefore={<PawPrint size={24} />} />
    <div className="hero-role-card"><RoleCard role="werewolf" animate={scene.animate} /></div>
    <p className="role-caption">白天阶段结束</p>
  </div>;
}
