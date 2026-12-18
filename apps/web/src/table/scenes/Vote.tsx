import { Vote } from 'lucide-react';
import { motion } from 'motion/react';
import { useMemo } from 'react';
import { Avatar } from '../Pieces';
import { voteLabels, voteResult } from '../labels';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export function VoteScene({ event, game, scene }: SceneProps<'vote'>) {
  const groups = useMemo(() => {
    const votes = new Map(event.tally.map((entry) => [entry.target, entry.votes]));
    const targets = [...new Set(event.ballots.map((ballot) => ballot.target).filter((target) => target !== null))];
    targets.sort((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0) || a - b);
    return [...targets, null].map((target) => ({
      target, ballots: event.ballots.filter((ballot) => ballot.target === target),
      votes: target == null ? undefined : votes.get(target) ?? 0,
    }));
  }, [event]);
  const chosen = event.outcome.kind === 'chosen' ? event.outcome.seat : null;
  const resultDelay = scene.animate ? Math.min(1.95, (event.ballots.length + 2) * .11) : 0;

  return <div className="vote-scene">
    <SceneTitle title="票型揭晓" titleBefore={<><Vote size={20} />{voteLabels[event.context]}</>} />
    <div className="panel vote-board" data-dense={groups.length > 6}>
      <div className="ballot-columns" style={{ gridTemplateColumns: `repeat(${groups.length > 6 ? Math.ceil(groups.length / 2) : groups.length},minmax(0,1fr))` }}>
        {groups.map((group) => {
          const target = game.seats.find((seat) => seat.seat === group.target);
          return <div key={group.target ?? 'abstain'} className="ballot-column" data-selected={group.target != null && group.target === chosen}>
            <header>{target && <Avatar seat={target} />}<div><h3>{group.target == null ? '弃票' : `${group.target} 号`}</h3>
              <span>{group.target == null ? `${group.ballots.length} 人` : `${group.votes} 票`}</span></div></header>
            <div className="ballot-voters">{group.ballots.map((ballot) => {
              const seat = game.seats.find((item) => item.seat === ballot.seat);
              return <motion.div key={ballot.seat} className="ballot-voter" initial={scene.animate ? { opacity: 0, y: -26, scale: .65 } : false}
                animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: scene.animate ? event.ballots.indexOf(ballot) * .11 : 0, duration: .32 }}>
                <Avatar seat={seat} /><span>{ballot.seat}</span>{ballot.weight !== 1 && <b>{ballot.weight} 票</b>}
              </motion.div>;
            })}</div>
          </div>;
        })}
      </div>
    </div>
    <motion.div className="vote-result" initial={scene.animate ? { opacity: 0, y: 15, scale: .92 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: resultDelay, duration: .32 }}>{voteResult(event)}</motion.div>
  </div>;
}
