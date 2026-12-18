import { motion } from 'motion/react';
import { RoleCard } from '../Pieces';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function GameStartScene({ event, scene }: SceneProps<'game_start'>) {
  return <div className="deal-scene">
    <SceneTitle title="请查收身份牌" titleBefore={`${event.playerCount} 位玩家已入席`} />
    <div className="deal-fan">{Array.from({ length: event.playerCount }, (_, index) => <motion.div className="fan-card" key={index}
      initial={scene.animate ? { x: -65, y: -18, opacity: 0 } : false} animate={{ x: 0, y: 0, opacity: 1 }}
      transition={{ delay: scene.animate ? .035 * index : 0 }}><RoleCard animate={false} /></motion.div>)}</div>
  </div>;
}
