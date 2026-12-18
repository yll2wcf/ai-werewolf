import { SceneTitle } from './Shared';
import { numberSeat } from '../labels';
import type { SceneProps } from './types';

const causes = { wolf: '狼刀', poison: '毒药', guard_save_conflict: '同守同救', exile: '放逐', shot: '枪杀', explode: '自爆' };

export function NightResolveScene({ event }: SceneProps<'night_resolve'>) {
  return <div className="night-action"><SceneTitle title="夜间结算" titleBefore="上帝视角" />
    <div className="panel resolve-grid">
      <span>刀口 · {numberSeat(event.wolfTarget)}</span><span>守护 · {numberSeat(event.guarded)}</span>
      <span>解药 · {numberSeat(event.saved)}</span><span>毒药 · {numberSeat(event.poisoned)}</span>
      <strong>{event.deaths.map((item) => `${numberSeat(item.seat)} ${causes[item.cause]}`).join('、') || '无人出局'}</strong>
    </div>
  </div>;
}
