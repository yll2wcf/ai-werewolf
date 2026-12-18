import { useEffect, useState } from 'react';
import type { Mixer } from '../../audio/mixer';
import { elapsed, useTable, type Scene } from '../../store/table';

export function useCueTime(scene: Scene, mixer?: Mixer) {
  const [position, setPosition] = useState(() => elapsed(useTable.getState().clock, useTable.getState().playback));
  useEffect(() => {
    let frame = 0;
    let last = 0;
    function tick(now: number) {
      const state = useTable.getState();
      if (state.scene?.revision !== scene.revision) return;
      if (now - last > 31) {
        last = now;
        const time = mixer?.audioPosition(scene.revision) ?? elapsed(state.clock, state.playback, now);
        setPosition(time);
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [scene.revision, mixer]);
  return position;
}
