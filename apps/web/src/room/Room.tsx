import type { CreateGameResponse, RoomInfo } from '@ww/shared';
import { Copy, DoorOpen, Router, Swords, WifiOff } from 'lucide-react';
import { motion } from 'motion/react';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { api, errorText, json } from '../app/api';
import { viewValue } from '../app/router';
import { Brand, Button, Dialog, Field } from '../ui/Controls';
import { toast } from '../ui/toast';
import { RoomSeats } from './RoomSeats';
import { acceptRoom, claimSeat, lastNickname, refreshRoom, roomView, useRoom, validNickname } from './store';
import { useRoomChannel } from './useRoomChannel';
import './room.css';

function InvitationCode({ address }: { address: string }) {
  const { cells, size } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(address);
    code.make();
    const count = code.getModuleCount();
    let cells = '';
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        // 保留四格静区，供支持反色的扫码器识别边界。
        if (code.isDark(row, column)) cells += `M${column + 4},${row + 4}h1v1h-1z`;
      }
    }
    return { cells, size: count + 8 };
  }, [address]);
  return <svg className="room-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="房间连接二维码">
    <rect width={size} height={size} fill="var(--night)" />
    <path d={cells} fill="var(--paper)" />
  </svg>;
}

async function copyAddress(address: string) {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(address);
    else {
      // 局域网 HTTP 通常没有 Clipboard API，旧式复制仍可由点击触发。
      const input = document.createElement('textarea');
      input.value = address;
      input.className = 'room-clipboard';
      document.body.append(input);
      try {
        input.select();
        if (!document.execCommand('copy')) throw new Error();
      } finally { input.remove(); }
    }
    toast('地址已复制。', 'success');
  } catch { toast('无法自动复制，请手动选中连接地址复制。'); }
}

export function Room() {
  const session = useRoom((state) => state.session);
  const room = useRoom((state) => state.room);
  const credential = useRoom((state) => state.credential);
  const connection = useRoomChannel();
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [seatToClaim, setSeatToClaim] = useState<number | null>(null);
  const [nickname, setNickname] = useState(lastNickname);
  const own = credential?.roomId === room?.roomId ? credential : null;

  useEffect(() => {
    if (connection !== 'ready') return;
    if (!room) window.location.hash = '#/';
    else if (room.status === 'playing') window.location.hash = `#/table?view=${viewValue(roomView(own, 'god'))}`;
  }, [connection, room, own]);

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (error) {
      toast(errorText(error));
      try { await refreshRoom(); } catch (refreshError) { toast(errorText(refreshError)); }
    } finally { setBusy(false); }
  }

  function claim(seat: number) {
    if (validNickname(nickname)) void act(async () => {
      await claimSeat(seat, nickname);
      setSeatToClaim(null);
    });
    else setSeatToClaim(seat);
  }

  const humans = room?.seats.filter((seat) => seat.brainKind === 'human') ?? [];
  const firstAddress = session?.lan.urls[0];
  return <main className="lobby room-page host-room">
    <div className="lobby-art" aria-hidden />
    <header className="room-header"><Brand /><h1>联机房间</h1></header>
    {connection !== 'ready' && <p className="room-notice" role="status"><Router size={17} />
      {connection === 'connecting' ? '正在连接房间…' : '与房间断开，正在重新连接…'}</p>}
    <motion.section className="panel room-invite" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .18 }}>
      <div><h2><Router size={22} />邀请玩家</h2>
        {!session?.lan.reachable ? <p className="room-warning"><WifiOff size={19} />
          <span>当前只有本机能访问。要让别的设备连进来，请用 <code>npm run lan</code> 启动服务。</span></p>
          : firstAddress ? <ul className="room-addresses">{session.lan.urls.map((address) => <li key={address}>
            <span>{address}</span><Button onClick={() => void copyAddress(address)}><Copy size={15} />复制地址</Button>
          </li>)}</ul> : <p className="room-warning">服务已开放局域网访问，当前没有可用的连接地址。</p>}
      </div>
      {session?.lan.reachable && firstAddress && <InvitationCode address={firstAddress} />}
    </motion.section>
    {room && <section className="panel room-roster">
      <div className="room-roster-heading"><h2>座位表</h2><span>{room.board.name}</span></div>
      <RoomSeats seats={room.seats} own={own?.seat} busy={busy || connection !== 'ready'}
        onClaim={own || room.status !== 'waiting' ? undefined : claim}
        onKick={room.status !== 'waiting' ? undefined : (seat) => void act(async () => {
          await api<{ room: RoomInfo }>('/room/kick', json('POST', { seat }));
        })} />
      <footer className="room-footer">
        <p>已入座 {humans.filter((seat) => seat.claimed).length} / {humans.length} 位，空位将由脚本 Bot 顶上</p>
        <div>
          <a className="button" href="#/"><DoorOpen size={17} />返回配置</a>
          <Button disabled={busy || connection !== 'ready'} onClick={() => setClosing(true)}>关闭房间</Button>
          <Button className="primary" disabled={busy || connection !== 'ready' || room.status !== 'waiting'} onClick={() => void act(async () => {
            await api<CreateGameResponse>('/room/start', json('POST', {}));
          })}><Swords size={17} />开始对局</Button>
        </div>
      </footer>
    </section>}
    {closing && <Dialog title="关闭联机房间" onClose={() => setClosing(false)}>
      <p>关闭后，所有玩家需要重新入座。</p>
      <footer><Button onClick={() => setClosing(false)}>取消</Button><Button className="primary" disabled={busy} onClick={() => void act(async () => {
        await api('/room', { method: 'DELETE' });
        acceptRoom(null);
        window.location.hash = '#/';
      })}>确认关闭</Button></footer>
    </Dialog>}
    {seatToClaim !== null && <Dialog title={`入座 ${seatToClaim} 号`} onClose={() => setSeatToClaim(null)}>
      <form onSubmit={(event) => { event.preventDefault(); claim(seatToClaim); }}>
        <Field label="玩家昵称"><input value={nickname} onChange={(event) => setNickname(event.target.value)} placeholder="输入 1–12 个字" maxLength={24} /></Field>
        <footer><Button className="primary" type="submit" disabled={busy || !validNickname(nickname)}>确认入座</Button></footer>
      </form>
    </Dialog>}
  </main>;
}
