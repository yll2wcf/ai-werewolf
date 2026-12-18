import { BadgeCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PublicGameInfo } from '@ww/shared';
import { Target } from '../Pieces';

export function SceneTitle({ title, titleBefore, detail }: { title: string; titleBefore?: ReactNode; detail?: ReactNode }) {
  return <header className="scene-heading">
    {titleBefore && <div className="scene-kicker">{titleBefore}</div>}
    <h2>{title}</h2>
    {detail && <p>{detail}</p>}
  </header>;
}

export function Person({ game, seat, raised, dead }: { game: PublicGameInfo; seat: number; raised?: boolean; dead?: boolean }) {
  return <Target seat={game.seats.find((entry) => entry.seat === seat)} number={seat} raised={raised} dead={dead} />;
}

export function AvatarMove({ seat, enabled }: { seat: number; enabled: boolean }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState<[number, number] | null>(null);
  useLayoutEffect(() => {
    const node = anchor.current;
    const seatAvatar = document.querySelector(`#seat-${seat} .seat-avatar`);
    const stage = node?.closest('.stage');
    if (!enabled || !node || !seatAvatar || !stage) return;
    const scale = stage.getBoundingClientRect().width / 1920;
    if (!scale) return;
    const from = node.getBoundingClientRect();
    const to = seatAvatar.getBoundingClientRect();
    setOffset([(to.left + to.width / 2 - from.left - from.width / 2) / scale,
      (to.top + to.height / 2 - from.top - from.height / 2) / scale]);
  }, [seat, enabled]);
  return <div className="badge-origin" ref={anchor}>{offset && <motion.span className="flying-badge"
    initial={{ x: 0, y: 0, scale: 1, opacity: 1 }} animate={{ x: offset[0], y: offset[1], scale: .26, opacity: [1, 1, 0] }}
    transition={{ delay: .65, duration: .75, ease: 'easeInOut' }}><BadgeCheck size={78} /></motion.span>}</div>;
}

export function Emblem({ className }: { className?: string }) {
  return <img className={className ?? 'scene-emblem'} src="/assets/ui/emblem.png" alt="" draggable={false} />;
}

export function splitLines(text: string): string[] {
  return text.match(/[^。！？!?；;\n]+[。！？!?；;]*/gu)?.map((part) => part.trim()).filter(Boolean) ?? [text];
}
