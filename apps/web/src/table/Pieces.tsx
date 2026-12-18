import { ROLES, type PublicSeatInfo, type RoleId } from '@ww/shared';
import { CircleHelp, Crosshair, Eye, FlaskConical, Hand, PawPrint, Shield, Sprout } from 'lucide-react';
import { motion } from 'motion/react';
import { memo, type CSSProperties } from 'react';
import './pieces.css';

export const roleIcons = {
  werewolf: PawPrint, villager: Sprout, seer: Eye, witch: FlaskConical,
  hunter: Crosshair, guard: Shield, idiot: CircleHelp,
};

export function RoleMark({ role, icon = false }: { role: RoleId; icon?: boolean }) {
  const meta = ROLES[role];
  const Icon = roleIcons[role];
  return <span className="role-mark" style={{ '--role': meta.color } as CSSProperties} title={meta.name} aria-label={meta.name}>
    {icon ? <Icon size={15} /> : meta.short}
  </span>;
}

export function Badge({ label, color }: { label: string; color?: string }) {
  return <span className="model-badge" style={{ '--model': color || '#bd9f74' } as CSSProperties} title={label}><i />{label}</span>;
}

export const Avatar = memo(function Avatar({ seat, className, judge = false }: {
  seat?: Pick<PublicSeatInfo, 'avatar' | 'name'>; className?: string; judge?: boolean;
}) {
  return <img className={className} src={judge ? '/assets/avatars/judge.webp' : seat?.avatar || '/assets/avatars/traveler.webp'} alt={judge ? '法官' : seat?.name ?? ''} draggable={false} />;
});

export function RoleCard({ role, animate = true, delay = .18 }: { role?: RoleId; animate?: boolean; delay?: number }) {
  return <div className="role-card-frame">
    {animate && <motion.img className="role-card-back" src="/assets/roles/back.webp" alt="" initial={{ rotateY: 0 }} animate={{ rotateY: -90 }}
      transition={{ delay, duration: .31, ease: 'easeIn' }} />}
    <motion.img className="role-card-face" src={`/assets/roles/${role ?? 'back'}.webp`} alt={role ? ROLES[role].name : '身份牌背面'}
      initial={animate ? { rotateY: 90 } : false} animate={{ rotateY: 0 }}
      transition={{ delay: animate ? delay + .3 : 0, duration: animate ? .42 : 0, ease: 'easeOut' }} />
  </div>;
}

export function Wave({ active = true }: { active?: boolean }) {
  return <div className="sound-wave" aria-hidden data-active={active}>{[9, 15, 23, 13, 28, 37, 17, 31, 43, 25, 36, 16, 25, 13, 20, 11, 7].map((height, index) =>
    <i key={index} style={{ '--bar': `${height}px`, '--i': index } as CSSProperties} />)}</div>;
}

export function Target({ seat, number, raised = false, dead = false }: {
  seat?: PublicSeatInfo; number?: number; raised?: boolean; dead?: boolean;
}) {
  return <div className="target-portrait" data-dead={dead}>
    <div className="target-photo"><Avatar seat={seat} />{raised && <Hand className="raised-hand" aria-hidden />}</div>
    <span>{seat || number != null ? `${seat?.seat ?? number} 号${seat ? ` · ${seat.name}` : ''}` : '未知座位'}</span>
  </div>;
}
