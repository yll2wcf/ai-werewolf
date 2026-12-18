/** 角色与板子定义（数据驱动：新增角色/板子只改这里和引擎对应的技能实现） */

export type RoleId = 'werewolf' | 'villager' | 'seer' | 'witch' | 'hunter' | 'guard' | 'idiot';
/** 阵营：狼人 / 好人 */
export type Camp = 'wolf' | 'good';
/** 屠边判定用的三类：狼 / 神 / 民 */
export type RoleClass = 'wolf' | 'god' | 'villager';

export interface RoleMeta {
  id: RoleId;
  /** 中文名 */
  name: string;
  /** 单字简称，座位角标用 */
  short: string;
  camp: Camp;
  cls: RoleClass;
  /** 技能说明（给玩家和 AI 看） */
  ability: string;
  /** 主题色（UI 用） */
  color: string;
}

export const ROLES: Record<RoleId, RoleMeta> = {
  werewolf: {
    id: 'werewolf', name: '狼人', short: '狼', camp: 'wolf', cls: 'wolf', color: '#c0392b',
    ability: '每晚与狼队友睁眼交流并共同袭击一名玩家（可空刀、可自刀）。白天轮到自己发言时可以选择自爆：立刻出局并直接进入黑夜。',
  },
  villager: {
    id: 'villager', name: '平民', short: '民', camp: 'good', cls: 'villager', color: '#8d9db6',
    ability: '没有任何特殊技能，依靠发言和投票找出狼人。',
  },
  seer: {
    id: 'seer', name: '预言家', short: '预', camp: 'good', cls: 'god', color: '#5dade2',
    ability: '每晚查验一名存活玩家的阵营，得到“好人”或“狼人”的结果。',
  },
  witch: {
    id: 'witch', name: '女巫', short: '巫', camp: 'good', cls: 'god', color: '#a569bd',
    ability: '拥有一瓶解药和一瓶毒药，各只能用一次，同一晚不能同时使用两瓶。解药未使用时每晚会得知被袭击的玩家。',
  },
  hunter: {
    id: 'hunter', name: '猎人', short: '猎', camp: 'good', cls: 'god', color: '#e67e22',
    ability: '被狼人袭击或被放逐出局时可以开枪带走一名玩家；被女巫毒杀时不能开枪。',
  },
  guard: {
    id: 'guard', name: '守卫', short: '守', camp: 'good', cls: 'god', color: '#48c9b0',
    ability: '每晚守护一名玩家使其免受狼人袭击，不能连续两晚守护同一人。守卫与女巫解药同时作用于同一人时，该玩家死亡（同守同救）。',
  },
  idiot: {
    id: 'idiot', name: '白痴', short: '痴', camp: 'good', cls: 'god', color: '#f4d03f',
    ability: '被放逐时翻牌亮明身份免于出局，但之后失去投票权（仍可发言）。夜晚被袭击或被毒照常死亡。',
  },
};

export function roleCamp(role: RoleId): Camp {
  return ROLES[role].camp;
}

/** 游戏规则开关（每个板子有默认值，开局时可覆盖） */
export interface RuleOptions {
  /** 是否有警长竞选（警长 1.5 票，决定发言顺序，死亡可移交/撕毁警徽） */
  sheriff: boolean;
  /** 女巫自救：never 全程不可 / first_night 仅首夜可 / always 全程可 */
  witchSelfSave: 'never' | 'first_night' | 'always';
  /** 同守同救是否致死 */
  guardSaveConflict: boolean;
  /** 前 N 夜死亡的玩家有遗言（标准为 1：仅首夜） */
  lastWordsNights: number;
  /** 胜利条件：slaughter_side 屠边（杀光神或杀光民）/ slaughter_all 屠城（杀光所有好人；或存活狼人数不少于存活好人数，且好人已没有带毒药的女巫和猎人） */
  winRule: 'slaughter_side' | 'slaughter_all';
  /** 狼人夜间讨论轮数（每轮每只狼发一句） */
  wolfChatRounds: number;
  /** 天数上限，超过判平局（防止死循环） */
  maxDays: number;
}

export interface BoardDef {
  id: string;
  name: string;
  tagline: string;
  playerCount: number;
  /** 角色列表，长度 = playerCount */
  roles: RoleId[];
  rules: RuleOptions;
}

const BASE_RULES: RuleOptions = {
  sheriff: true,
  witchSelfSave: 'first_night',
  guardSaveConflict: true,
  lastWordsNights: 1,
  winRule: 'slaughter_side',
  wolfChatRounds: 1,
  maxDays: 12,
};

const rep = (role: RoleId, n: number): RoleId[] => Array.from({ length: n }, () => role);

export const BOARDS: BoardDef[] = [
  {
    id: 'classic12_idiot',
    name: '预女猎白 · 12人标准局',
    tagline: '4狼 4民 预言家 女巫 猎人 白痴｜警长竞选｜屠边',
    playerCount: 12,
    roles: [...rep('werewolf', 4), ...rep('villager', 4), 'seer', 'witch', 'hunter', 'idiot'],
    rules: { ...BASE_RULES },
  },
  {
    id: 'classic12_guard',
    name: '预女猎守 · 12人进阶局',
    tagline: '4狼 4民 预言家 女巫 猎人 守卫｜警长竞选｜屠边',
    playerCount: 12,
    roles: [...rep('werewolf', 4), ...rep('villager', 4), 'seer', 'witch', 'hunter', 'guard'],
    rules: { ...BASE_RULES },
  },
  {
    id: 'standard9',
    name: '预女猎 · 9人快节奏',
    tagline: '3狼 3民 预言家 女巫 猎人｜无警长｜屠边',
    playerCount: 9,
    roles: [...rep('werewolf', 3), ...rep('villager', 3), 'seer', 'witch', 'hunter'],
    rules: { ...BASE_RULES, sheriff: false },
  },
  {
    id: 'quick6',
    name: '预女 · 6人速战局',
    tagline: '2狼 2民 预言家 女巫｜无警长｜屠城｜适合测试与短视频',
    playerCount: 6,
    roles: [...rep('werewolf', 2), ...rep('villager', 2), 'seer', 'witch'],
    rules: { ...BASE_RULES, sheriff: false, winRule: 'slaughter_all', maxDays: 8 },
  },
];

export function getBoard(id: string): BoardDef {
  const b = BOARDS.find((x) => x.id === id);
  if (!b) throw new Error(`未知板子: ${id}`);
  return b;
}
