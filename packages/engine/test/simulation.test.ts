import assert from 'node:assert/strict';
import {
  BOARDS, aliveSeats, applyEvent, createTableState, randomLegalResponse, reduceEvents,
  type Ballot, type DecisionRequest, type DecisionResponse, type GameEvent, type Rand, type TableState,
} from '@ww/shared';
import { it } from 'vitest';
import { runGame } from '../src/index';
import { createRng } from '../src/rng';

it.each(BOARDS)('$id：300 局随机对抗和坏响应可正常结算', async (board) => {
  let decisions = 0;
  let badResponses = 0;
  for (let i = 0; i < 300; i++) {
    const seed = `${board.id}-${i}`;
    const rng = createRng(`机器人-${seed}`);
    const table = createTableState();
    const events: GameEvent[] = [];
    const requests: DecisionRequest[] = [];
    const requestErrors: unknown[] = [];
    let lastProtected: number | null = null;
    let hasAntidote = true;
    let hasPoison = true;
    let wolfTarget: number | null = null;

    const result = await runGame({ gameId: seed, seed, board, rules: board.rules }, {
      decide: async (req) => {
        requests.push(req);
        try {
          checkRequest(req, table, lastProtected, hasAntidote, hasPoison, wolfTarget);
        } catch (error) {
          requestErrors.push(error);
        }
        decisions++;
        if (rng() >= 0.1) return bot(req, rng);
        badResponses++;
        switch (Math.floor(rng() * 5)) {
          case 0: throw new Error('模拟模型调用失败');
          case 1: return {};
          case 2: return null as unknown as DecisionResponse;
          case 3: return { target: 999, poison: -99 };
          default: return { target: '2', speech: 123, thought: [], run: '是',
            withdraw: 1, save: '真', explode: '爆', direction: 0 } as unknown as DecisionResponse;
        }
      },
      emit: async (event) => {
        assert.equal(event.seq, events.length + 1);
        assert.ok(event.day === table.day || event.day === table.day + 1);
        if (event.day > table.day) {
          assert.ok(event.type === 'phase' && event.phase === 'night');
        }
        checkVisibility(event, table);
        if (event.type === 'death') assert.ok(table.seats[event.seat - 1].alive);
        if (event.type === 'phase' && event.phase === 'night') wolfTarget = null;
        if (event.type === 'guard_protect') lastProtected = event.target;
        if (event.type === 'wolf_kill') wolfTarget = event.target;
        if (event.type === 'witch_act') {
          if (event.saved !== null) hasAntidote = false;
          if (event.poisoned !== null) hasPoison = false;
        }
        if (event.type === 'vote') checkTally(event.ballots, event.tally);
        events.push(event);
        applyEvent(table, event);
      },
    });

    assert.deepEqual(requestErrors, [], seed);
    assert.equal(result.eventCount, events.length, seed);
    const full = reduceEvents(events);
    assert.deepEqual(full, table, seed);
    assert.deepEqual(aliveSeats(full), result.survivors, seed);
    assert.equal(full.winner, result.winner, seed);
    assert.equal(full.winReason, result.reason, seed);
    assert.equal(full.day, result.days, seed);
    assert.equal(full.sheriff, Reflect.get(result, 'sheriff'), seed);
    assert.ok(full.sheriff === null || result.survivors.includes(full.sheriff), seed);
    assert.ok(result.days <= board.rules.maxDays, seed);
    assert.equal(full.phase, 'over', seed);
    assert.equal(new Set(requests.map(({ id }) => id)).size, requests.length, seed);
    const publicEvents = events.filter(({ vis }) => vis === 'public');
    const hidden = reduceEvents(publicEvents.slice(0, -1));
    const revealed = new Set(publicEvents.flatMap((event) => event.type === 'role_reveal' ? [event.seat] : []));
    assert.deepEqual(hidden.seats.filter(({ role }) => role !== null).map(({ seat }) => seat),
      hidden.seats.filter(({ seat }) => revealed.has(seat)).map(({ seat }) => seat), seed);
    assert.deepEqual(reduceEvents(publicEvents), full, seed);
    assert.deepEqual(events.slice(0, board.playerCount + 3).map(({ type, day }) => [type, day]), [
      ['game_start', 0], ...board.roles.map(() => ['deal', 0]), ['phase', 0], ['narrate', 0],
    ]);
  }
  assert.ok(badResponses / decisions > 0.08 && badResponses / decisions < 0.12);
});

function bot(req: DecisionRequest, rng: Rand): DecisionResponse {
  const choice = randomLegalResponse(req, rng);
  if (req.kind === 'speech') {
    return { ...choice, explode: req.canExplode && rng() < 0.025 };
  }
  if (['wolf_kill', 'vote', 'guard_protect', 'badge_pass'].includes(req.kind) && rng() < 0.12) {
    return { target: null };
  }
  return choice;
}

function checkRequest(
  req: DecisionRequest, state: TableState, lastProtected: number | null,
  hasAntidote: boolean, hasPoison: boolean, wolfTarget: number | null,
) {
  assert.equal(req.day, state.day);
  assert.match(req.id, new RegExp(`^d${req.day}-${req.kind}-s${req.seat}-[1-9][0-9]*$`));
  const actor = state.seats[req.seat - 1];
  assert.ok(actor);
  const alive = aliveSeats(state);
  const otherAlive = alive.filter((seat) => seat !== req.seat);
  const aliveVoters = state.seats.filter(({ alive: present, canVote }) => present && canVote).map(({ seat }) => seat);
  switch (req.kind) {
    case 'wolf_chat':
    case 'wolf_kill':
      assert.ok(actor.alive && actor.role === 'werewolf' && state.nightStep === 'wolf');
      assert.deepEqual(req.teammates, otherAlive.filter((seat) => state.seats[seat - 1].role === 'werewolf'));
      assert.deepEqual(req.candidates, alive);
      if (req.kind === 'wolf_chat') assert.ok(req.teammates.length > 0);
      break;
    case 'guard_protect':
      assert.ok(actor.alive && actor.role === 'guard' && state.nightStep === 'guard');
      assert.equal(req.lastProtected, lastProtected);
      assert.deepEqual(req.candidates, alive.filter((seat) => seat !== lastProtected));
      break;
    case 'witch_act': {
      assert.ok(actor.alive && actor.role === 'witch' && state.nightStep === 'witch');
      const selfSave = state.rules?.witchSelfSave === 'always'
        || (state.rules?.witchSelfSave === 'first_night' && req.day === 1);
      assert.equal(req.victim, hasAntidote ? wolfTarget : null);
      assert.equal(req.canSave, hasAntidote && wolfTarget !== null && (wolfTarget !== req.seat || selfSave));
      assert.equal(req.canPoison, hasPoison);
      assert.deepEqual(req.poisonCandidates, otherAlive);
      break;
    }
    case 'seer_check':
      assert.ok(actor.alive && actor.role === 'seer' && state.nightStep === 'seer');
      assert.deepEqual(req.candidates, otherAlive);
      break;
    case 'sheriff_run':
      assert.ok(actor.alive && state.phase === 'sheriff' && state.day <= 2);
      break;
    case 'sheriff_withdraw':
      assert.ok(actor.alive && actor.candidate === 'running');
      assert.deepEqual(req.candidates, state.seats.filter(({ candidate }) => candidate === 'running').map(({ seat }) => seat));
      break;
    case 'speech':
      assert.equal(state.speaker, req.seat);
      assert.equal(state.speakerContext, req.context);
      assert.equal(actor.alive, req.context !== 'last_words');
      if (req.context === 'sheriff_campaign') assert.equal(actor.candidate, 'running');
      if (req.context === 'sheriff_pk' || req.context === 'exile_pk') {
        assert.ok(state.lastVote?.outcome.kind === 'tie' && state.lastVote.outcome.seats.includes(req.seat));
      }
      assert.equal(req.canExplode, actor.role === 'werewolf'
        && (req.context === 'sheriff_campaign' || req.context === 'discussion'));
      assert.equal(req.maxChars, req.context === 'sheriff_campaign' || req.context === 'discussion' ? 200 : 120);
      break;
    case 'vote':
      assert.ok(actor.alive && actor.canVote && !req.candidates.includes(req.seat));
      if (req.context === 'exile') {
        assert.deepEqual(req.candidates, aliveVoters.filter((seat) => seat !== req.seat));
      } else if (req.context === 'sheriff') {
        assert.equal(actor.candidate, 'none');
        assert.deepEqual(req.candidates, state.seats.filter(({ candidate }) => candidate === 'running').map(({ seat }) => seat));
      } else {
        assert.ok(state.lastVote?.outcome.kind === 'tie');
        const tied = state.lastVote.outcome.seats;
        assert.deepEqual(req.candidates, tied);
        if (req.context === 'sheriff_pk') assert.equal(actor.candidate, 'none');
        else assert.ok(!tied.includes(req.seat));
      }
      break;
    case 'hunter_shoot':
      assert.ok(!actor.alive && actor.role === 'hunter' && actor.death?.day === req.day);
      assert.ok(actor.death.cause === 'exile' || actor.death.cause === 'night');
      assert.deepEqual(req.candidates, alive);
      break;
    case 'badge_pass':
      assert.ok(!actor.alive && actor.death?.day === req.day && state.sheriff === req.seat);
      assert.deepEqual(req.candidates, alive);
      break;
    case 'speech_order':
      assert.ok(actor.alive && state.sheriff === req.seat);
      break;
  }
}

function checkVisibility(event: GameEvent, table: TableState) {
  switch (event.type) {
    case 'deal':
    case 'guard_protect':
    case 'witch_info':
    case 'witch_act':
    case 'seer_check':
      assert.deepEqual(event.vis, { seats: [event.seat] });
      break;
    case 'wolf_chat':
    case 'wolf_kill':
      assert.equal(event.vis, 'wolves');
      break;
    case 'thought':
    case 'night_resolve':
      assert.equal(event.vis, 'god');
      break;
    case 'hunter_shot':
      assert.deepEqual(event.vis, event.target === null ? { seats: [event.seat] } : 'public');
      break;
    case 'role_reveal':
      assert.equal(event.vis, 'public');
      assert.equal(event.role, table.seats[event.seat - 1].role);
      assert.ok(['werewolf', 'idiot', 'hunter'].includes(event.role));
      break;
    case 'game_start':
      assert.equal(event.vis, 'public');
      assert.deepEqual([...event.roles], BOARDS.find(({ id }) => id === event.boardId)?.roles);
      assert.equal('roleAssignment' in event, false);
      break;
    default:
      assert.equal(event.vis, 'public');
      assert.equal('role' in event, false);
      assert.equal(event.type === 'game_over', 'roles' in event);
  }
}

function checkTally(ballots: Ballot[], tally: { target: number; votes: number }[]) {
  const targets = new Set(ballots.flatMap(({ target }) => target === null ? [] : [target]));
  assert.deepEqual(tally, [...targets].map((target) => ({
    target, votes: ballots.filter((ballot) => ballot.target === target).reduce((sum, ballot) => sum + ballot.weight, 0),
  })).sort((a, b) => b.votes - a.votes || a.target - b.target));
}
