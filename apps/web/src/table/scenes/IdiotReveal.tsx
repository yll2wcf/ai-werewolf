import { RoleCard } from '../Pieces';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function IdiotRevealScene({ event, scene }: SceneProps<'idiot_reveal'>) {
  return <div className="reveal-scene"><SceneTitle title={`${event.seat} 号翻牌`} titleBefore="白痴" />
    <div className="hero-role-card"><RoleCard role="idiot" animate={scene.animate} /></div>
    <p className="role-caption">免于出局 · 失去投票权</p>
  </div>;
}
