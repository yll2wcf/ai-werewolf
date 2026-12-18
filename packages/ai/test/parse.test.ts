import type { DecisionRequest } from '@ww/shared';
import { describe, expect, it } from 'vitest';
import { cleanSpeech, parseDecision } from '../src/parse';

const base = { seat: 3, day: 2, id: '解析测试' };
const vote = { ...base, kind: 'vote', context: 'exile', candidates: [5, 7] } satisfies DecisionRequest;
const speech = { ...base, kind: 'speech', context: 'discussion', canExplode: false, maxChars: 70 } as const;
const pack = (fields: object) => JSON.stringify({ thought: '我要对比票型。', notes: '继续盯7号。', ...fields });

describe('决策解析', () => {
  it('修复围栏、前后废话、尾逗号和数字座位', () => {
    const dirty = '以下是我的回答\n```json\n{"target": "7号", "thought": "5号改票了", "notes": "盯票",}\n```\n回答完毕';
    expect(parseDecision(dirty, vote, 180)).toEqual({ response: { target: 7, thought: '5号改票了' }, notes: '盯票' });
    expect(parseDecision(pack({ target: '5' }), vote, 180).response.target).toBe(5);
    expect(parseDecision(pack({ target: null }), vote, 180).response.target).toBeNull();
  });

  it.each([
    ['非法座位', pack({ target: 9 }), /target.*5、7/u],
    ['混入后缀的非法座位', pack({ target: '7号投给你' }), /target/u],
    ['缺失目标', pack({}), /target/u],
    ['缺失独白', '{"target": 5, "notes": ""}', /thought/u],
    ['缺失备忘', '{"target": 5, "thought": "票很关键"}', /notes/u],
    ['纯废话', '这局我想投7号。', /JSON/u],
  ])('%s 给出可重试的错误', (_, raw, error) => {
    expect(() => parseDecision(raw, vote, 180)).toThrow(error);
  });

  it('清理动作、引号、名字、格式和换行，按两个上限较小值截断', () => {
    const parsed = parseDecision(pack({
      speech: '“3号：**老陈：**（敲桌）我怀疑7号。\n> 他昨天投了6号。🙂',
      thought: '想'.repeat(90), notes: '记'.repeat(210),
    }), speech, 10, '老陈');
    expect(parsed.response.speech).toBe('我怀疑7号。');
    expect(parsed.response.thought).toHaveLength(80);
    expect(parsed.notes).toHaveLength(200);
    expect(cleanSpeech('甲乙丙丁戊己', 5)).toBe('甲乙丙丁戊');
    expect(cleanSpeech('老陈得听票型。', 30, '老陈')).toBe('老陈得听票型。');
    expect(parseDecision(pack({ speech: '甲'.repeat(90) }), speech, 100).response.speech).toHaveLength(70);
  });

  it('校验受限制的行动、布尔字段和查验候选', () => {
    const witch = { ...base, kind: 'witch_act', victim: 1, canSave: true, canPoison: true, poisonCandidates: [5, 7] } as const satisfies DecisionRequest;
    expect(() => parseDecision(pack({ save: true, poison: null }), { ...witch, canSave: false }, 180)).toThrow(/不能使用解药/u);
    expect(() => parseDecision(pack({ save: true, poison: null }), { ...witch, victim: null }, 180)).toThrow(/不能使用解药/u);
    expect(() => parseDecision(pack({ save: false, poison: 5 }), { ...witch, canPoison: false }, 180)).toThrow(/不能使用毒药/u);
    expect(() => parseDecision(pack({ save: true, poison: 5 }), witch, 180)).toThrow(/同时/u);
    expect(parseDecision(pack({ save: false, poison: '5号' }), witch, 180).response).toMatchObject({ save: false, poison: 5 });
    expect(() => parseDecision(pack({ run: 'true' }), { ...base, kind: 'sheriff_run' }, 180)).toThrow(/布尔值/u);
    expect(() => parseDecision(pack({ speech: '我自爆。', explode: true }), speech, 180)).toThrow(/不允许自爆/u);
    expect(() => parseDecision(pack({ speech: '我自爆。' }), { ...speech, canExplode: true }, 180)).toThrow(/explode/u);
    expect(() => parseDecision(pack({ target: null }), { ...base, kind: 'seer_check', candidates: [5] }, 180)).toThrow(/target/u);
    expect(() => parseDecision(pack({ direction: 'left' }), { ...base, kind: 'speech_order' }, 180)).toThrow(/asc 或 desc/u);
  });
});
