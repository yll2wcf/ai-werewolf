import { readFileSync, writeFileSync } from 'node:fs';
import { getBoard, type DecisionRequest, type NewGameEvent } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { buildSystem, buildTurn } from '../src/prompt';
import { pickTwist, twists } from '../src/prompt/manual';
import { context, options } from './fixtures';

const publicEvents: NewGameEvent[] = [
  { day: 1, vis: 'public', type: 'phase', phase: 'sheriff' },
  { day: 1, vis: 'public', type: 'sheriff_signup', candidates: [3, 6, 11] },
  { day: 1, vis: 'public', type: 'speech', seat: 6, context: 'sheriff_campaign', text: '我是预言家，查验11号是好人。3号说验8号，得先解释怎么选的。' },
  { day: 1, vis: 'public', type: 'sheriff_withdraw', seat: 11 },
  { day: 1, vis: 'public', type: 'sheriff_result', sheriff: 3, reason: 'elected' },
  { day: 1, vis: 'public', type: 'night_result', deaths: [2] },
  { day: 1, vis: 'public', type: 'death', seat: 2, cause: 'night' },
  { day: 1, vis: 'public', type: 'speech', seat: 2, context: 'last_words', text: '6号说先听3号，结果警上第一个打他，我希望大家记住这句话。' },
  { day: 1, vis: 'public', type: 'speech', seat: 8, context: 'discussion', text: '我先信3号，6号的金水我还得听。' },
  { day: 1, vis: 'public', type: 'vote', context: 'exile', ballots: [
    { seat: 3, target: 6, weight: 1.5 }, { seat: 5, target: 6, weight: 1 },
    { seat: 6, target: 3, weight: 1 }, { seat: 8, target: null, weight: 1 },
  ], tally: [{ target: 6, votes: 2.5 }, { target: 3, votes: 1 }], outcome: { kind: 'chosen', seat: 6 } },
  { day: 1, vis: 'public', type: 'death', seat: 6, cause: 'exile' },
];
const speech: DecisionRequest = { id: '样例发言', day: 2, seat: 3, kind: 'speech', context: 'discussion', maxChars: 150, canExplode: false };
const ownCheck: NewGameEvent = { day: 1, vis: { seats: [3] }, type: 'seer_check', seat: 3, target: 8, result: 'good' };
const secretChat: NewGameEvent = { day: 2, vis: 'wolves', type: 'wolf_chat', seat: 5, round: 1, text: '狼队秘密口径，千万别说漏。' };
const outsiders: NewGameEvent[] = [
  { day: 2, vis: { seats: [8] }, type: 'seer_check', seat: 8, target: 12, result: 'wolf' },
  { day: 2, vis: { seats: [10] }, type: 'witch_info', seat: 10, victim: 7 },
  { day: 2, vis: 'god', type: 'thought', seat: 8, about: 'speech', text: '上帝视角秘密。' },
];

function seerScene() {
  return context('seer', [
    ownCheck, ...publicEvents,
    { day: 2, vis: { seats: [3] }, type: 'seer_check', seat: 3, target: 5, result: 'wolf' },
    { day: 2, vis: 'public', type: 'night_result', deaths: [] },
    { day: 2, vis: 'public', type: 'phase', phase: 'discussion' },
  ]);
}

describe('分座位提示词', () => {
  it('保留原话、票型和该座位可见的查验与出局方式', () => {
    const opts = options();
    const ctx = seerScene();
    const { user, schema } = buildTurn(opts, speech, ctx, '8号是金水。');
    expect(user).toContain('你的查验：8号是好人');
    expect(user).toContain('第2夜5号是狼人');
    expect(user).toContain('3号→6号（1.5票）、5号→6号、6号→3号、8号→弃票');
    expect(user).toContain('白天发言，8号：我先信3号，6号的金水我还得听。');
    expect(user).toContain('6号（第1天放逐）');
    expect(user).toContain('最多 150 字');
    expect(schema).toMatchObject({ required: ['thought', 'speech', 'notes'], additionalProperties: false });
    expect(buildSystem(opts, ctx)).toContain('警徽流');
    expect(buildSystem(opts, ctx)).toContain('老陈');
  });

  it('压缩早期发言并保留近期原文及旧票型，守住座位可见性', () => {
    const oldSpeech = '甲'.repeat(60) + '这一段太早了' + '乙'.repeat(12_100);
    const latest = '昨晚我改了票，今天会说明原因。';
    const ctx = context('seer', [
      ownCheck,
      { day: 1, vis: 'public', type: 'speech', seat: 4, context: 'discussion', text: oldSpeech },
      ...publicEvents, secretChat, ...outsiders,
      { day: 2, vis: 'public', type: 'speech', seat: 8, context: 'discussion', text: latest },
    ]);
    const { user } = buildTurn(options(), speech, ctx, '');
    expect(user).toContain('甲'.repeat(60) + '……');
    expect(user).toContain(latest);
    expect(user).toContain('8号→弃票');
    expect(user).toContain('你的查验：8号是好人');
    for (const hidden of ['这一段太早了', '狼队秘密口径', '12号是狼人', '上帝视角秘密', '你看到刀口']) {
      expect(user).not.toContain(hidden);
    }
    const clean = { ...ctx, events: ctx.events.filter((e) => e.vis === 'public' || (typeof e.vis === 'object' && e.vis.seats.includes(3))) };
    expect(buildTurn(options(), speech, clean, '').user).toBe(user);
  });

  it('按实际板子和规则开关生成系统提示', () => {
    const board = getBoard('quick6');
    const rules = { ...board.rules, witchSelfSave: 'never', wolfChatRounds: 3, lastWordsNights: 0 } as const;
    const system = buildSystem(options({ board, rules }), context('witch'));
    for (const rule of ['6人', '没有警长竞选', '屠城', '全局不能自救', '讨论 3 轮', '夜间出局者没有遗言']) expect(system).toContain(rule);
    expect(system).not.toContain('12人');
    expect(system).not.toContain('同守同救');
  });

  it('屠城局的系统提示写明狼人数不少于好人数即狼队胜', () => {
    const board = getBoard('quick6');
    expect(buildSystem(options({ board, rules: board.rules }), context('werewolf'))).toContain('存活狼人数不少于存活好人数');
    expect(buildSystem(options(), context('werewolf'))).not.toContain('存活狼人数不少于存活好人数');
  });

  it('最近三次发言用过口头禅时，本次任务要求换开头', () => {
    const hint = '本次不要再用';
    const speech: DecisionRequest = { id: '发言', seat: 3, day: 2, kind: 'speech', context: 'discussion', maxChars: 180, canExplode: false };
    const said = (text: string, seat = 3): NewGameEvent => ({ day: 1, vis: 'public', type: 'speech', seat, context: 'discussion', text });
    const turn = (events: NewGameEvent[], req: DecisionRequest = speech) => buildTurn(options(), req, context('villager', events), '').user;
    expect(turn([])).not.toContain(hint);
    expect(turn([said('我们一条一条捋。5号的票有问题。')])).toContain(hint);
    // 别人说了同一句话不算；自己隔了三次发言没再说，也放开。
    expect(turn([said('我们一条一条捋。先听我说。', 4)])).not.toContain(hint);
    expect(turn([said('我们一条一条捋。'), said('5号有问题。'), said('我投5号。'), said('过。')])).not.toContain(hint);
    const vote: DecisionRequest = { id: '投票', seat: 3, day: 2, kind: 'vote', context: 'exile', candidates: [4, 5] };
    expect(turn([said('我们一条一条捋。')], vote)).not.toContain(hint);
  });

  it('自己说过的话标“（你）”，并提醒座位号就是自己', () => {
    const opts = options();
    const ctx = context('werewolf', [
      { day: 1, vis: 'wolves', type: 'wolf_chat', seat: 5, round: 1, text: '3号继续深水，我来悍跳。' },
      { day: 1, vis: 'wolves', type: 'wolf_chat', seat: 3, round: 1, text: '行，我深水。' },
      { day: 1, vis: 'public', type: 'speech', seat: 3, context: 'discussion', text: '我先听后面的。' },
    ], [5]);
    const chat: DecisionRequest = { id: '夜聊', day: 2, seat: 3, kind: 'wolf_chat', round: 1, teammates: [5], candidates: [1, 2, 4] };
    const { user } = buildTurn(opts, chat, ctx, '');
    expect(user).toContain('狼队夜聊第1轮，5号：3号继续深水，我来悍跳。');
    expect(user).toContain('狼队夜聊第1轮，3号（你）：行，我深水。');
    expect(user).toContain('白天发言，3号（你）：我先听后面的。');
    expect(user).toContain('你是3号，轮到自己的分工就说“我”');
    expect(buildTurn(opts, speech, ctx, '').user).toContain('轮到你（3号）做白天发言');
    expect(buildSystem(opts, ctx)).toContain('“3号”就是你自己');
  });

  it('女巫的毒药留到中后期时，在任务里催她用掉', () => {
    const opts = options();
    const ctx = context('witch');
    const act = (day: number, poisonCandidates: number[]): DecisionRequest =>
      ({ id: '用药', day, seat: 3, kind: 'witch_act', victim: null, canSave: false, canPoison: true, poisonCandidates });
    const many = [1, 2, 4, 5, 6, 7, 8, 9];
    expect(buildTurn(opts, act(2, many), ctx, '').user).not.toContain('带着它出局就白费了');
    expect(buildTurn(opts, act(3, many), ctx, '').user).toContain('毒药已经留到第 3 夜');
    expect(buildTurn(opts, act(2, [1, 2, 4, 5]), ctx, '').user).toContain('毒药已经留到第 2 夜');   // 6 人局第 2 夜就算后期
    const spent: DecisionRequest = { id: '用药', day: 4, seat: 3, kind: 'witch_act', victim: null, canSave: false, canPoison: false, poisonCandidates: [] };
    expect(buildTurn(opts, spent, ctx, '').user).not.toContain('带着它出局就白费了');
    expect(buildSystem(opts, ctx)).toContain('毒药跟着你出局就白费了');
  });

  it('本局锦囊按种子和座位小概率发放，整局不变，可以关掉', () => {
    const seeds = Array.from({ length: 400 }, (_, i) => `对局${i}`);
    const dealt = seeds.filter((seed) => pickTwist('werewolf', seed, 3) !== null);
    expect(dealt.length).toBeGreaterThan(60);     // 默认约四分之一
    expect(dealt.length).toBeLessThan(140);
    expect(new Set(dealt.map((seed) => pickTwist('werewolf', seed, 3))).size).toBe(twists.werewolf.length);
    expect(pickTwist('werewolf', dealt[0], 3)).toBe(pickTwist('werewolf', dealt[0], 3));
    expect(seeds.every((seed) => pickTwist('villager', seed, 3, 0) === null)).toBe(true);
    expect(seeds.every((seed) => twists.hunter.includes(pickTwist('hunter', seed, 3, 1)!))).toBe(true);
    // 拿不拿到只看种子和座位，和底牌无关：换一张底牌，同一个座位要么都有要么都没有
    expect(seeds.filter((seed) => pickTwist('seer', seed, 3) !== null)).toEqual(dealt);

    const ctx = context('werewolf', [], [5]);
    const withTwist = buildSystem(options({ seed: dealt[0] }), ctx);
    expect(withTwist).toContain(`本局锦囊（只有你知道）：${pickTwist('werewolf', dealt[0], 3)}`);
    expect(withTwist).toContain('不合适就按常规打');
    const plain = buildSystem(options({ seed: seeds.find((seed) => !dealt.includes(seed))! }), ctx);
    expect(plain).not.toContain('本局锦囊');
    expect(plain).toContain('下面是常规打法，不是规定');
  });

  it('仓库内附两份从当前提示词生成的完整样例', () => {
    const seer = seerScene();
    const wolfPublic = publicEvents.map((event) => event.type === 'speech' && event.context === 'sheriff_campaign'
      ? { ...event, text: '我是预言家，查验11号是好人。3号抢着替8号站边，警下留意这两个人。' } : event);
    const wolves = context('werewolf', [
      ...wolfPublic, { day: 2, vis: 'public', type: 'phase', phase: 'night' },
      { ...secretChat, text: '6号出局前跟3号争警徽，明天把这张票讲成好人互踩。8号开始盘我，今晚可以刀他。' },
      { day: 2, vis: 'wolves', type: 'wolf_chat', seat: 11, round: 1, text: '3号手上有警徽，别自刀。我建议先刀8号，明天我继续倒钩。' },
    ], [5, 6, 11]);
    const chat: DecisionRequest = {
      id: '样例夜聊', seat: 3, day: 2, kind: 'wolf_chat', candidates: [1, 3, 4, 5, 7, 8, 9, 10, 11, 12], teammates: [5, 11], round: 1,
    };
    const opts = options();
    const examples = [
      ['seer-day-2.txt', seer, speech, '8号金水但投了弃票，问他原因。前一晚说了5号和11号的警徽流。'],
      ['wolf-chat.txt', wolves, chat, '6号已经出局，我白天继续装平民，保持对8号的质疑。'],
    ] as const;
    for (const [file, ctx, req, notes] of examples) {
      const { user, schema } = buildTurn(opts, req, ctx, notes);
      const text = `系统提示\n\n${buildSystem(opts, ctx)}\n\n用户提示\n\n${user}\n\n输出约束\n\n${JSON.stringify(schema, null, 2)}\n`;
      const path = new URL(`./__samples__/${file}`, import.meta.url);
      if (process.env.WW_UPDATE_AI_SAMPLES === '1') writeFileSync(path, text);
      expect(readFileSync(path, 'utf8')).toBe(text);
      if (req.kind === 'wolf_chat') {
        expect(user).toContain('明天把这张票讲成好人互踩');
        expect(user).toContain('6号（已出局）');
      }
    }
  });
});
