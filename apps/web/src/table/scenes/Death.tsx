import { Crosshair, Moon, Sparkles, Vote } from 'lucide-react';
import { motion } from 'motion/react';
import { deathLabels } from '../labels';
import { Person, SceneTitle } from './Shared';
import type { SceneProps } from './types';

const icons = { night: Moon, exile: Vote, shot: Crosshair, explode: Sparkles };

export function DeathScene({ event, game, scene }: SceneProps<'death'>) {
  const Icon = icons[event.cause];
  return <div className="death-scene" data-cause={event.cause}>
    <SceneTitle title={`${event.seat} 号出局`} titleBefore={<><Icon size={21} />{deathLabels[event.cause]}</>} />
    <motion.div className="action-row" initial={scene.animate ? { opacity: 0, scale: 1.11 } : false} animate={{ opacity: 1, scale: 1 }}>
      <Person game={game} seat={event.seat} dead />
    </motion.div>
  </div>;
}
