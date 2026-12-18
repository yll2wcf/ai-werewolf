import { ROLES } from '@ww/shared';
import { RoleCard } from '../Pieces';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function RoleRevealScene({ event, scene }: SceneProps<'role_reveal'>) {
  return <div className="reveal-scene"><SceneTitle title={`${event.seat} 号亮出身份`} titleBefore="身份揭晓" />
    <div className="hero-role-card"><RoleCard role={event.role} animate={scene.animate} /></div>
    <div className="role-caption" style={{ color: ROLES[event.role].color }}>{ROLES[event.role].name}</div>
  </div>;
}
