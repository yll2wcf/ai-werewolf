import type { CommentaryCueKind, DecisionKind, Phase } from '@ww/shared';

export const COMMENTARY_NAMES: Record<CommentaryCueKind, string> = {
  opening: '开场介绍', night_recap: '昨夜复盘', sheriff: '警长竞选结果', discussion: '发言梳理',
  vote: '票型揭晓', moment: '突发名场面', finale: '终局总结',
};

export const DECISION_NAMES: Record<DecisionKind, string> = {
  wolf_chat: '狼人夜聊', wolf_kill: '选择刀口', guard_protect: '守卫守护', witch_act: '女巫用药',
  seer_check: '预言家查验', sheriff_run: '上警', sheriff_withdraw: '退水', speech: '发言',
  vote: '投票', hunter_shoot: '猎人开枪', speech_order: '选择发言方向', badge_pass: '移交警徽',
};

export const PHASE_NAMES: Record<Phase, string> = {
  setup: '发牌', night: '黑夜', sheriff: '警长竞选', dawn: '天亮', discussion: '白天发言', vote: '放逐投票', over: '结束',
};
