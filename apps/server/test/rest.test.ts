import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_PRESENTATION, type MetaResponse, type ProviderProfile } from '@ww/shared';
import { describe, expect, it, vi } from 'vitest';
import { begin, connect, game, server, temporary } from './helpers';

describe('服务端接口', () => {
  it('默认模型库包含九个未启用的官方模板档案', async () => {
    const { app } = await server();
    const data = (await app.inject('/api/providers')).json<ProviderProfile[]>();
    expect(data).toHaveLength(9);
    expect(data.every(({ enabled, apiKey }) => !enabled && apiKey === '')).toBe(true);
    expect(data.some(({ id, kind }) => id === 'deepseek' && kind === 'openai')).toBe(true);
    expect(data.some(({ id, kind }) => id === 'claude' && kind === 'anthropic')).toBe(true);
  });

  it('模型密钥只返回打码，空串和回传打码都保留原密钥', async () => {
    const received: string[] = [];
    const { app, dir } = await server({
      testProvider: async ({ apiKey }) => {
        received.push(apiKey ?? '');
        return { ok: true, latencyMs: 3, sample: '响应 ' + apiKey };
      },
    });
    const url = '/api/providers/local-test';
    const secret = 'sk-测试服务端私钥-abcd';
    const profile = { id: 'local-test', kind: 'openai', enabled: true, baseURL: 'http://127.0.0.1:9001/v1', model: 'local', name: '本地测试', label: '本地' };
    for (const apiKey of [secret, '', 'sk-****abcd']) {
      const response = await app.inject({ method: 'PUT', url, payload: { ...profile, apiKey } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ apiKey: 'sk-****abcd' });
      expect(response.body).not.toContain(secret);
    }
    const list = await app.inject('/api/providers');
    expect(list.body).not.toContain(secret);
    expect(list.json<ProviderProfile[]>().find(({ id }) => id === profile.id)?.apiKey).toBe('sk-****abcd');
    const result = await app.inject({ method: 'POST', url: url + '/test' });
    expect(result.json().sample).toBe('响应 [密钥已隐藏]');
    expect(received).toEqual([secret]);
    const saved = JSON.parse(await readFile(join(dir, 'providers.json'), 'utf8')) as ProviderProfile[];
    expect(saved.find(({ id }) => id === profile.id)?.apiKey).toBe(secret);
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: url + '/test' })).statusCode).toBe(404);
  });

  it('开局校验返回中文 400，错误请求不会打断正在进行的对局', async () => {
    const { app } = await server();
    const running = await begin(app, game('quick6', [1]));
    const valid = game();
    const wrongSeat = structuredClone(valid);
    wrongSeat.seats[5].seat = 5;
    const unknownProvider = structuredClone(valid);
    unknownProvider.seats[0].brain = { kind: 'llm', providerId: '不存在的模型' };
    const disabledProvider = structuredClone(valid);
    disabledProvider.seats[0].brain = { kind: 'llm', providerId: 'deepseek' };
    const cases: [object, string][] = [
      [{ ...valid, boardId: '随机板' }, '找不到指定的板子'],
      [{ ...valid, seats: valid.seats.slice(1) }, '座位数必须等于板子人数'],
      [wrongSeat, '座位号必须从 1 连续编号且不能重复'],
      [unknownProvider, '模型档案不存在或未启用'],
      [disabledProvider, '模型档案不存在或未启用'],
      [{ ...valid, roleAssignment: valid.roleAssignment!.map(() => 'werewolf') }, '指定身份必须与板子'],
      [{ ...valid, roleAssignment: [{}, ...valid.roleAssignment!.slice(1)] }, '指定身份必须与板子'],
      [{ ...valid, presentation: { speed: 10 } }, '演出速度'],
      [{ ...valid, rules: { maxDays: -1 } }, '天数上限'],
    ];
    for (const [payload, message] of cases) {
      const response = await app.inject({ method: 'POST', url: '/api/games', payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toContain(message);
    }

    const current = (await app.inject('/api/games/current')).json().game;
    expect(current).toMatchObject({ gameId: running, humanSeats: [1], status: 'running', presentation: { ...DEFAULT_PRESENTATION, tts: false } });
    expect(current.seats[0]).toMatchObject({ brainKind: 'human' });
    expect(current.seats[0].brain).toBeUndefined();
  });

  it('WebSocket 要先声明视角，只准真人进入座位，并支持切换和 ping', async () => {
    const { app } = await server();
    const peer = await connect(app);
    // 心跳不要求先握手（房间关闭后被取消视角的连接还会继续发心跳），其他消息要先声明视角。
    peer.send({ t: 'ping' });
    await peer.wait('pong');
    peer.send({ t: 'decision', requestId: 'none', response: { target: null } });
    expect((await peer.wait('error')).message).toContain('先选择观战视角');
    peer.send({ t: 'hello', viewer: { kind: 'seat', seat: 2 } });
    const rejected = await peer.wait('error', (message) => message.message.includes('真人座位'));
    expect(rejected.message).toContain('真人座位');
    peer.send({ t: 'hello', viewer: { kind: 'audience' } });
    expect((await peer.wait('welcome')).game).toBeNull();
    const id = await begin(app, game('quick6', [1]));
    await peer.wait('game', (message) => message.game.gameId === id);
    peer.send({ t: 'hello', viewer: { kind: 'seat', seat: 1 } });
    await peer.wait('welcome', ({ viewer }) => viewer.kind === 'seat' && viewer.seat === 1);
    peer.send({ t: 'ping' });
    await peer.wait('pong');
    peer.send({ t: 'control', action: 'stop' });
    await peer.wait('welcome', ({ game }) => game?.status === 'aborted');
  });

  it('提供元数据、音色试听、MP3 和 SPA 路径，并限制开发用 CORS', async () => {
    const dataDir = await temporary();
    const webDir = await temporary();
    const key = 'a'.repeat(40);
    const audioUrl = '/tts/' + key + '.mp3';
    await mkdir(join(dataDir, 'tts-cache'));
    await writeFile(join(dataDir, 'tts-cache', key + '.mp3'), Buffer.from([255, 243, 68, 196]));
    await writeFile(join(dataDir, 'tts-cache', key + '.json'), '{}');
    await writeFile(join(webDir, 'index.html'), '<html>月夜议会</html>');
    await writeFile(join(webDir, 'main.js'), 'console.log("月夜议会")');
    const { app } = await server({
      dataDir, webDir, tts: { available: true, synthesize: async () => ({ audioUrl, durationMs: 400 }) },
    });
    const meta = (await app.inject('/api/meta')).json<MetaResponse>();
    expect(meta).toMatchObject({ ttsAvailable: true, version: '0.1.0' });
    expect(meta.boards).toHaveLength(4);
    expect(meta.personas).toHaveLength(16);
    expect(meta.voices).toHaveLength(11);
    expect((await app.inject({
      method: 'POST', url: '/api/tts/preview', payload: { text: '天黑请闭眼。', voice: { engine: 'edge', voiceId: 'zh-CN-YunyangNeural' } },
    })).json()).toEqual({ audioUrl, durationMs: 400 });
    const audio = await app.inject(audioUrl);
    expect(audio.headers['content-type']).toBe('audio/mpeg');
    expect(audio.statusCode).toBe(200);
    expect(audio.rawPayload.length).toBe(4);
    expect((await app.inject('/tts/' + key + '.json')).statusCode).toBe(404);
    expect((await app.inject('/studio/replays')).body).toContain('月夜议会');
    expect((await app.inject('/main.js')).body).toContain('console.log');
    expect((await app.inject('/api/unknown')).statusCode).toBe(404);
    expect((await app.inject('/assets/missing.webp')).statusCode).toBe(404);
    const local = await app.inject({ url: '/api/meta', headers: { origin: 'http://localhost:5173' } });
    expect(local.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const external = await app.inject({ url: '/api/meta', headers: { origin: 'https://example.com' } });
    expect(external.headers['access-control-allow-origin']).toBeUndefined();
  });
});
