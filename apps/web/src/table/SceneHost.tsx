import type { DirectorView } from '@ww/director';
import type { Highlight, PublicGameInfo, RoomInfo } from '@ww/shared';
import { AnimatePresence, motion } from 'motion/react';
import type { Mixer } from '../audio/mixer';
import { useTable } from '../store/table';
import { BadgeScene } from './scenes/Badge';
import { DealScene } from './scenes/Deal';
import { DeathScene } from './scenes/Death';
import { GameOverScene } from './scenes/GameOver';
import { GameStartScene } from './scenes/GameStart';
import { GuardProtectScene } from './scenes/GuardProtect';
import { HunterShotScene } from './scenes/HunterShot';
import { IdiotRevealScene } from './scenes/IdiotReveal';
import { NarrateScene } from './scenes/Narrate';
import { NightResolveScene } from './scenes/NightResolve';
import { NightResultScene } from './scenes/NightResult';
import { NightStepScene } from './scenes/NightStep';
import { PhaseScene } from './scenes/Phase';
import { RoleRevealScene } from './scenes/RoleReveal';
import { SeerCheckScene } from './scenes/SeerCheck';
import { SelfExplodeScene } from './scenes/SelfExplode';
import { SheriffResultScene } from './scenes/SheriffResult';
import { SheriffSignupScene } from './scenes/SheriffSignup';
import { SheriffWithdrawScene } from './scenes/SheriffWithdraw';
import { SpeechScene } from './scenes/Speech';
import { SpeechOrderScene } from './scenes/SpeechOrder';
import { TurnScene } from './scenes/Turn';
import { Emblem, SceneTitle } from './scenes/Shared';
import { VoteScene } from './scenes/Vote';
import { WitchActScene } from './scenes/WitchAct';
import { WitchInfoScene } from './scenes/WitchInfo';
import { WolfChatScene } from './scenes/WolfChat';
import { WolfKillScene } from './scenes/WolfKill';
import './scenes/scenes.css';

export function SceneHost({ game, mixer, clean, demo, guest, room, highlights, highlightView, onReplaySeek }: {
  game: PublicGameInfo; mixer: Mixer; clean: boolean; demo: boolean; guest: boolean; room: RoomInfo | null;
  highlights: readonly Highlight[]; highlightView: DirectorView; onReplaySeek?: (highlight: Highlight) => void;
}) {
  const scene = useTable((state) => state.scene);
  const props = scene && { game, scene, mixer };

  function content() {
    if (!props || !scene) return <div className="procession-scene"><Emblem /><SceneTitle title="等待议会开场" /></div>;
    const { event } = scene;
    switch (event.type) {
      case 'phase': return <PhaseScene {...props} event={event} />;
      case 'narrate': return <NarrateScene {...props} event={event} />;
      case 'speech': return <SpeechScene {...props} event={event} />;
      case 'night_step': return <NightStepScene {...props} event={event} />;
      case 'wolf_chat': return <WolfChatScene {...props} event={event} />;
      case 'wolf_kill': return <WolfKillScene {...props} event={event} />;
      case 'witch_info': return <WitchInfoScene {...props} event={event} />;
      case 'witch_act': return <WitchActScene {...props} event={event} />;
      case 'seer_check': return <SeerCheckScene {...props} event={event} />;
      case 'guard_protect': return <GuardProtectScene {...props} event={event} />;
      case 'night_resolve': return <NightResolveScene {...props} event={event} />;
      case 'sheriff_signup': return <SheriffSignupScene {...props} event={event} />;
      case 'sheriff_withdraw': return <SheriffWithdrawScene {...props} event={event} />;
      case 'sheriff_result': return <SheriffResultScene {...props} event={event} />;
      case 'vote': return <VoteScene {...props} event={event} />;
      case 'night_result': return <NightResultScene {...props} event={event} />;
      case 'death': return <DeathScene {...props} event={event} />;
      case 'role_reveal': return <RoleRevealScene {...props} event={event} />;
      case 'idiot_reveal': return <IdiotRevealScene {...props} event={event} />;
      case 'hunter_shot': return <HunterShotScene {...props} event={event} />;
      case 'self_explode': return <SelfExplodeScene {...props} event={event} />;
      case 'badge': return <BadgeScene {...props} event={event} />;
      case 'deal': return <DealScene {...props} event={event} />;
      case 'game_start': return <GameStartScene {...props} event={event} />;
      case 'speech_order': return <SpeechOrderScene {...props} event={event} />;
      case 'game_over': return <GameOverScene {...props} event={event} clean={clean} demo={demo}
        guest={guest} room={room} highlights={highlights} view={highlightView} onReplaySeek={onReplaySeek} />;
      case 'turn': return <TurnScene {...props} event={event} />;
      case 'thought': return null;
    }
  }

  return <section className="central-stage" aria-label="中央舞台" data-scene={scene?.event.type}>
    <div className="stage-ornament ornament-top" aria-hidden><i /></div>
    <AnimatePresence initial={false} mode="sync">
      <motion.div className="scene-layer" key={scene?.revision ?? 'waiting'}
        initial={scene?.animate ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }}
        exit={scene?.animate ? { opacity: 0, transition: { duration: .14 } } : { opacity: 0, transition: { duration: 0 } }}
        transition={{ duration: .25 }}>{content()}</motion.div>
    </AnimatePresence>
    <div className="stage-ornament ornament-bottom" aria-hidden><i /></div>
  </section>;
}
