import { DoorOpen, Eye, Hourglass, LoaderCircle, UserRoundPlus, WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { errorText } from '../app/api';
import { Button, Field } from '../ui/Controls';
import { toast } from '../ui/toast';
import { RoomSeats } from './RoomSeats';
import { claimSeat, lastNickname, leaveSeat, refreshRoom, rememberNickname, useRoom, validNickname } from './store';
import { useRoomChannel } from './useRoomChannel';
import './room.css';

export function Join() {
  const room = useRoom((state) => state.room);
  const credential = useRoom((state) => state.credential);
  const host = useRoom((state) => state.session?.host);
  const connection = useRoomChannel();
  const [name, setName] = useState(lastNickname);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const own = credential?.roomId === room?.roomId ? credential : null;
  const canJoin = room?.seats.some((seat) => seat.seat === selected && seat.brainKind === 'human' && !seat.claimed);

  useEffect(() => {
    if (connection === 'ready' && room?.status === 'playing' && own) window.location.hash = `#/table?view=seat:${own.seat}`;
  }, [connection, room?.status, own]);
  useEffect(() => { setSelected(null); }, [room?.roomId, own]);

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (error) {
      toast(errorText(error));
      try { await refreshRoom(); } catch (refreshError) { toast(errorText(refreshError)); }
    } finally { setBusy(false); }
  }

  const status = room?.status === 'playing' ? 'playing' : own ? 'claimed' : room ? 'select' : 'empty';
  return <main className="lobby room-page join-page">
    <div className="lobby-art" aria-hidden />
    <section className="panel join-panel">
      <header className="join-title">
        <img src="/assets/ui/emblem.png" alt="" /><h1>月夜议会</h1>
        {host && <a className="button" href="#/"><DoorOpen size={16} />返回大厅</a>}
      </header>
      {connection !== 'ready' && <p className="room-notice" role="status">{connection === 'connecting' ? <LoaderCircle size={17} className="loading-spinner" /> : <WifiOff size={17} />}
        {connection === 'connecting' ? '正在连接房间…' : '与房间断开，正在重新连接…'}</p>}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={status} className="join-content" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }} transition={{ duration: .18 }}>
          {status === 'empty' && connection === 'ready' && <div className="join-message"><Hourglass /><h2>房主还没有创建房间</h2></div>}
          {status === 'playing' && <div className="join-message"><Eye /><h2>对局已经开始</h2>
            {!own && (room?.allowSpectators ? <a className="button primary" href="#/table?view=audience"><Eye size={17} />旁观</a>
              : <p>本局暂未开放旁观，请等待这局结束。</p>)}</div>}
          {status === 'claimed' && own && <h2>已入座 {own.seat} 号 · 等待房主开始</h2>}
          {status === 'select' && <><h2>选择座位</h2>
            <Field label="玩家昵称"><input placeholder="输入 1–12 个字" value={name} maxLength={24}
              onChange={(event) => setName(event.target.value)} onBlur={() => rememberNickname(name)} /></Field></>}
          {room?.status === 'waiting' && <RoomSeats seats={room.seats} own={own?.seat} selected={selected}
            busy={busy || connection !== 'ready'} onSelect={own ? undefined : setSelected} />}
          {status === 'select' && <footer><Button className="primary" disabled={busy || connection !== 'ready' || !canJoin || !validNickname(name)}
            onClick={() => { if (selected !== null) void act(() => claimSeat(selected, name)); }}><UserRoundPlus size={17} />入座</Button></footer>}
          {status === 'claimed' && own && <footer><Button disabled={busy || connection !== 'ready'} onClick={() => void act(() => leaveSeat(own))}>
            <DoorOpen size={17} />离座</Button></footer>}
        </motion.div>
      </AnimatePresence>
    </section>
  </main>;
}
