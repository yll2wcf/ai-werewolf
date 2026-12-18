import { COMMENTATOR_AVATAR, COMMENTATOR_NAME } from '@ww/shared';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { Mixer } from '../audio/mixer';
import { elapsed, useTable, type CommentaryScene } from '../store/table';
import { useCommentaryPreference } from './commentaryPreference';

function CommentaryCaption({ item, mixer }: { item: CommentaryScene; mixer: Mixer }) {
  const [position, setPosition] = useState(item.clock.position);
  useEffect(() => {
    let frame = 0;
    let last = -Infinity;
    function tick(now: number) {
      const state = useTable.getState();
      if (state.commentary?.revision !== item.revision) return;
      if (now - last >= 31) {
        last = now;
        setPosition(mixer.audioPosition(item.revision) ?? elapsed(state.commentary.clock, state.playback, now));
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [item.revision, mixer]);
  const captions = item.media.captions;
  const active = captions?.findIndex((caption) => position >= caption.startMs && position < caption.endMs) ?? -1;
  const latest = captions?.findLastIndex((caption) => position >= caption.startMs) ?? -1;
  return <p className="commentary-text">{captions?.length
    ? latest < 0 ? '…' : captions.slice(0, latest + 1).map((caption, index) =>
      <span key={index} data-current={index === (active < 0 ? latest : active)}>{caption.text}</span>)
    : item.line.text}</p>;
}

export function CommentaryBar({ mixer, placement }: { mixer: Mixer; placement: 'speech' | 'stage' }) {
  const commentary = useTable((state) => state.commentary);
  const paused = useTable((state) => state.playback.paused);
  const speech = useTable((state) => state.scene?.event.type === 'speech');
  const enabled = useCommentaryPreference((state) => state.enabled);
  const item = enabled && speech === (placement === 'speech') ? commentary : null;
  return <div className={`commentary-slot commentary-${placement}`}><AnimatePresence>
    {item && <motion.aside key={item.revision} className="panel commentary-bar"
      aria-label="解说字幕" data-speaking={!paused}
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
      transition={{ duration: .15 }}>
      <img src={COMMENTATOR_AVATAR} alt="" />
      <strong>{COMMENTATOR_NAME} · 解说</strong>
      <CommentaryCaption item={item} mixer={mixer} />
    </motion.aside>}
  </AnimatePresence></div>;
}
