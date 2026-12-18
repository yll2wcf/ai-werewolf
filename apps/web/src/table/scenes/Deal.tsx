import { ROLES } from '@ww/shared';
import { motion } from 'motion/react';
import { useTable } from '../../store/table';
import { RoleCard } from '../Pieces';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function DealScene({ event, scene, game }: SceneProps<'deal'>) {
  const viewer = useTable((state) => state.viewer);
  if (viewer.kind === 'seat') return <div className="reveal-scene deal-scene">
    <SceneTitle title="你的身份是……" titleBefore={`${event.seat} 号座位`} />
    <div className="hero-role-card"><RoleCard role={event.role} animate={scene.animate} delay={0} /></div><div className="role-caption">{ROLES[event.role].name}</div>
  </div>;
  return <div className="deal-scene">
    <SceneTitle title="身份发牌" detail={`${event.seat} 号已收到身份牌`} />
    <div className="deal-fan">{game.seats.map((seat, index) => <motion.div className="fan-card" key={seat.seat}
      initial={scene.animate ? { x: -90, opacity: 0 } : false} animate={{ x: 0, opacity: .95 }}
      transition={{ delay: scene.animate ? index * .035 : 0 }}><RoleCard animate={false} /></motion.div>)}</div>
  </div>;
}
