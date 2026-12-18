import { MoonStar, Sunrise } from 'lucide-react';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function NightResultScene({ event, game }: SceneProps<'night_result'>) {
  return <div className="procession-scene">
    <SceneTitle title={event.deaths.length ? '昨夜死讯' : '平安夜'}
      titleBefore={event.deaths.length ? <Sunrise size={23} /> : <MoonStar size={23} />}
      detail={event.deaths.length ? undefined : '昨夜无人出局'} />
    <div className="action-row">{event.deaths.map((seat) => <Person key={seat} game={game} seat={seat} dead />)}</div>
  </div>;
}
