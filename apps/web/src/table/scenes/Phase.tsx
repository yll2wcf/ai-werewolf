import { Crown, MoonStar, Sun, Vote, AudioLines, Layers, Trophy } from 'lucide-react';
import { motion } from 'motion/react';
import { phaseTitles } from '../labels';
import type { SceneProps } from './types';

const icons = { setup: Layers, night: MoonStar, dawn: Sun, sheriff: Crown, discussion: AudioLines, vote: Vote, over: Trophy };

export function PhaseScene({ event, scene }: SceneProps<'phase'>) {
  const Icon = icons[event.phase];
  return <div className="phase-scene" data-phase={event.phase}>
    <div className="phase-halo" aria-hidden><i /><i /><i /></div>
    {event.phase === 'dawn' && <motion.div className="dawn-beams" aria-hidden initial={scene.animate ? { opacity: 0 } : false} animate={{ opacity: .75 }} transition={{ duration: 1.25 }} />}
    <motion.div className="phase-copy" initial={scene.animate ? { opacity: 0, y: 22, scale: .97 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .56 }}>
      <div className="phase-icon"><Icon size={42} strokeWidth={1.4} /></div>
      {event.day > 0 && <p>第 {event.day} {event.phase === 'night' ? '夜' : '天'}</p>}
      <h2>{phaseTitles[event.phase]}</h2><div className="phase-rule" />
    </motion.div>
  </div>;
}
