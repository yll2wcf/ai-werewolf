import type { EventOf, GameEventType, PublicGameInfo } from '@ww/shared';
import type { Mixer } from '../../audio/mixer';
import type { Scene } from '../../store/table';

export interface SceneProps<K extends GameEventType> {
  event: EventOf<K>;
  game: PublicGameInfo;
  scene: Scene;
  mixer: Mixer;
}
