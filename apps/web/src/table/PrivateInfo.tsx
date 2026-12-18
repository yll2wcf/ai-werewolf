import { ROLES, type EventOf, type Viewer } from '@ww/shared';
import { BookOpen, Layers } from 'lucide-react';
import { useState } from 'react';
import { useTable } from '../store/table';
import { Button, Dialog } from '../ui/Controls';
import { numberSeat } from './labels';
import { RoleCard } from './Pieces';

export function PrivateInfo({ viewer }: { viewer: Extract<Viewer, { kind: 'seat' }> }) {
  const [open, setOpen] = useState<'role' | 'info' | null>(null);
  const events = useTable((state) => state.events);
  const role = useTable((state) => state.table.seats[viewer.seat - 1]?.role);
  const pending = useTable((state) => state.pending?.request);
  const deal = events.find((event): event is EventOf<'deal'> => event.type === 'deal' && event.seat === viewer.seat);
  const checks = events.filter((event): event is EventOf<'seer_check'> => event.type === 'seer_check' && event.seat === viewer.seat);
  const actions = events.filter((event): event is EventOf<'witch_act'> => event.type === 'witch_act' && event.seat === viewer.seat);
  const victim = events.findLast((event): event is EventOf<'witch_info'> => event.type === 'witch_info' && event.seat === viewer.seat);
  const guard = events.findLast((event): event is EventOf<'guard_protect'> => event.type === 'guard_protect' && event.seat === viewer.seat);
  return <div className="private-tools">
    <Button onClick={() => setOpen('role')}><Layers size={18} />我的身份牌</Button>
    <Button onClick={() => setOpen('info')}><BookOpen size={18} />我的信息</Button>
    {open === 'role' && <Dialog title={role ? `你的身份 · ${ROLES[role].name}` : '等候发牌'} onClose={() => setOpen(null)}>
      <div className="private-role"><RoleCard role={role ?? undefined} animate={!!role} /></div>
      {role && <p>{ROLES[role].ability}</p>}
    </Dialog>}
    {open === 'info' && <Dialog title={`${viewer.seat} 号 · 我的信息`} onClose={() => setOpen(null)}>
      <div className="private-info">
        <p>身份：{role ? ROLES[role].name : '尚未发牌'}</p>
        {deal?.teammates.length ? <p>狼队友：{deal.teammates.map((seat) => numberSeat(seat)).join('、')}</p> : null}
        {role === 'witch' && <>
          <p>解药：{actions.some((event) => event.saved != null) ? '已使用' : '尚未使用'}</p>
          <p>毒药：{actions.some((event) => event.poisoned != null) ? '已使用' : '尚未使用'}</p>
          {victim && <p>第 {victim.day} 夜刀口：{numberSeat(victim.victim, '未知')}</p>}
          {pending?.kind === 'witch_act' && pending.victim != null && <p>当前刀口：{numberSeat(pending.victim)}</p>}
        </>}
        {role === 'seer' && <><h3>查验记录</h3>{checks.length
          ? checks.map((event) => <p key={event.seq}>第 {event.day} 夜 · {numberSeat(event.target)} · {event.result === 'wolf' ? '狼人' : '好人'}</p>)
          : <p>尚无查验记录。</p>}</>}
        {guard && <p>第 {guard.day} 夜守护：{numberSeat(guard.target, '空守')}</p>}
      </div>
    </Dialog>}
  </div>;
}
