import { ROLES, type NightStep, type RoleId } from '@ww/shared';
import { MoonStar } from 'lucide-react';
import { roleIcons } from '../Pieces';
import { nightLabels } from '../labels';
import { SceneTitle } from './Shared';
import type { SceneProps } from './types';

const steps: { step: NightStep; role: RoleId }[] = [
  { step: 'guard', role: 'guard' }, { step: 'wolf', role: 'werewolf' },
  { step: 'witch', role: 'witch' }, { step: 'seer', role: 'seer' },
];

export function NightSteps({ roles, active }: { roles: RoleId[]; active: NightStep | null }) {
  return <div className="night-steps">{steps.filter(({ role }) => roles.includes(role)).map(({ step, role }) => {
    const Icon = roleIcons[role];
    return <div key={step} className={active === step ? 'active' : undefined} style={active === step ? { color: ROLES[role].color } : undefined}>
      <Icon size={24} /><span>{nightLabels[step]}</span>
    </div>;
  })}</div>;
}

export function NightStepScene({ event, game }: SceneProps<'night_step'>) {
  return <div className="night-step-scene">
    <NightSteps roles={game.board.roles} active={event.status === 'begin' ? event.step : null} />
    <div className="scene-sigil"><MoonStar size={53} strokeWidth={1.25} /></div>
    <SceneTitle title={event.status === 'begin' ? `${nightLabels[event.step]}正在行动…` : `${nightLabels[event.step]}已闭眼`}
      titleBefore={`第 ${event.day} 夜`} />
  </div>;
}
