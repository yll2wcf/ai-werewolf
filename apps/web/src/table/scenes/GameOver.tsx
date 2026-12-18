import { BookOpen, DoorOpen, PawPrint, RotateCcw, Scale, Sun } from 'lucide-react';
import type { DirectorView } from '@ww/director';
import { ROLES, type CreateGameResponse, type Highlight, type RoomInfo } from '@ww/shared';
import { motion } from 'motion/react';
import { memo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { api, errorText, json } from '../../app/api';
import { viewValue } from '../../app/router';
import { roomView, useRoom } from '../../room/store';
import { Button } from '../../ui/Controls';
import { toast } from '../../ui/toast';
import { SettlementHighlights } from '../Highlights';
import { useTable } from '../../store/table';
import { Badge, RoleCard } from '../Pieces';
import { winnerLabels } from '../labels';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

export const GameOverScene = memo(function GameOverScene({
  event, game, scene, clean, demo, guest, room, highlights, view, onReplaySeek,
}: SceneProps<'game_over'> & {
  clean: boolean; demo: boolean; guest: boolean; room: RoomInfo | null;
  highlights: readonly Highlight[]; view: DirectorView; onReplaySeek?: (highlight: Highlight) => void;
}) {
  const replayReady = useTable((state) => state.replayReady);
  const [starting, setStarting] = useState(false);
  async function restart() {
    setStarting(true);
    try {
      await api<CreateGameResponse>('/room/start', json('POST', {}));
      const target = viewValue(roomView(useRoom.getState().credential, 'god'));
      window.location.hash = `#/table?view=${target}`;
    } catch (error) { toast(errorText(error)); }
    finally { setStarting(false); }
  }

  const eliminated = useTable(useShallow((state) => state.table.seats.filter((seat) => !seat.alive).map((seat) => seat.seat)));
  const Icon = event.winner === 'good' ? Sun : event.winner === 'wolf' ? PawPrint : Scale;
  return <div className="over-scene" data-winner={event.winner}>
    <div className="over-banner"><SceneTitle title={winnerLabels[event.winner]} titleBefore={<><Icon size={24} />对局结算 · 第 {event.day} 天</>} detail={event.reason} /></div>
    <div className="over-roster" data-size={event.roles.length}>{event.roles.map(({ seat, role }, index) => {
      const info = game.seats.find((value) => value.seat === seat);
      const dead = eliminated.includes(seat);
      return <motion.div className="over-card" data-dead={dead} key={seat} initial={scene.animate ? { opacity: 0, y: 16 } : false}
        animate={{ opacity: 1, y: 0 }} transition={{ delay: scene.animate ? index * .055 : 0 }}>
        <RoleCard role={role} animate={scene.animate} delay={.12 + .055 * index} />
        <div className="over-player">{seat} · {info?.name ?? `${seat} 号`}</div>
        <div className="over-state"><span style={{ color: ROLES[role].color }}>{ROLES[role].name}</span><span>{dead ? '出局' : '存活'}</span></div>
        {info && <Badge label={info.modelLabel} color={info.modelColor} />}
      </motion.div>;
    })}</div>
    <SettlementHighlights highlights={highlights} gameId={game.gameId} guest={guest || clean} view={view} onSeek={onReplaySeek} replayReady={replayReady} />
    {!clean && <div className="over-actions">
      {guest ? <a className="button primary" href="#/join"><DoorOpen size={19} />返回房间</a> : <>
        {room && !demo
          ? <Button className="primary" disabled={starting || (!onReplaySeek && room.status !== 'waiting')} onClick={() => void restart()}><RotateCcw size={19} />再来一局</Button>
          : <a className="button primary" href="#/?again=1"><RotateCcw size={19} />再来一局</a>}
        {!demo && (onReplaySeek || replayReady
          ? <a className="button" href={`#/replay/${encodeURIComponent(game.gameId)}`}><BookOpen size={19} />查看回放</a>
          : <Button disabled title="终局演出结束后可查看回放"><BookOpen size={19} />正在保存回放</Button>)}
        {room && !demo
          ? <a className="button" href="#/room"><DoorOpen size={19} />回到房间</a>
          : <a className="button" href="#/"><DoorOpen size={19} />返回大厅</a>}
      </>}
    </div>}
  </div>;
});
