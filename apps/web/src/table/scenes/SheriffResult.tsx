import { BadgeCheck } from 'lucide-react';
import { AvatarMove, Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

const reason = { elected: '票选当选', sole: '唯一候选人', no_candidate: '无人上警', no_voter: '无人拥有警下投票权', tie: '再次平票', exploded: '狼人在竞选中自爆' };

export function SheriffResultScene({ event, game, scene }: SceneProps<'sheriff_result'>) {
  return <div className="procession-scene">
    <SceneTitle title={event.sheriff == null ? '警徽流失' : `${event.sheriff} 号当选警长`} titleBefore={<BadgeCheck size={22} />} detail={reason[event.reason]} />
    {event.sheriff != null && <><div className="action-row"><Person game={game} seat={event.sheriff} /></div><AvatarMove seat={event.sheriff} enabled={scene.animate} /></>}
  </div>;
}
