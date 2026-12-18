import { detectHighlights, highlightsFor, type DirectorView } from '@ww/director';
import type { GameEvent, Highlight, HighlightKind, ViewerSpec } from '@ww/shared';

export function highlightView(viewer: ViewerSpec): DirectorView {
  return viewer.kind === 'god' ? 'god' : 'audience';
}

export function visibleHighlights(events: readonly GameEvent[], view: DirectorView) {
  return highlightsFor(detectHighlights(events), view);
}

export function markPosition(events: readonly Pick<GameEvent, 'seq'>[], highlight: Pick<Highlight, 'startSeq' | 'endSeq'>) {
  const index = events.findIndex(({ seq }) => seq >= highlight.startSeq);
  if (index < 0 || events[index].seq > highlight.endSeq) return;
  return { seq: events[index].seq, percent: index / Math.max(1, events.length - 1) * 100 };
}

export const highlightLabels: Record<HighlightKind, string> = {
  fake_seer: '悍跳预言家', seer_claim: '起跳预言家', witch_save: '女巫救人', witch_poison: '女巫用毒',
  guard_block: '守卫守中', peaceful_night: '平安夜', double_death: '一夜双死', god_killed: '神职出局',
  sheriff_elected: '警长当选', badge_lost: '警徽流失', tie_vote: '平票 PK', close_vote: '一票之差',
  exile_wolf: '放逐狼人', exile_good: '好人被放逐', exile: '放逐', hunter_shot: '猎人开枪',
  self_explode: '狼人自爆', idiot_reveal: '白痴翻牌', last_stand: '残局决胜', game_over: '终局',
};
