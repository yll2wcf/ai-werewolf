import {
  COMMENTATOR_NAME, DEFAULT_COMMENTARY, DEFAULT_PRESENTATION, ROLES,
  type CommentaryOptions, type CreateGameRequest, type CreateGameResponse, type MetaResponse, type RoomInfo, type VoiceConfig,
  type ProviderProfile, type PublicGameInfo, type RoleId, type RuleOptions, type SeatConfig,
} from '@ww/shared';
import { CirclePlay, Clapperboard, Dice5, Mars, MoonStar, PiggyBank, RotateCcw, Router, Settings2, Swords, UserRound, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, errorText, json } from '../app/api';
import { acceptRoom } from '../room/store';
import { Button, Dialog, Field, Select, Toggle } from '../ui/Controls';
import { toast } from '../ui/toast';
import { RoleMark, Badge } from '../table/Pieces';
import { assignmentValid, brainValue, chooseBrain, defaultSetup, drawRoster, loadSetup, saveSetup, tierGroups, TRAVELER } from './setupConfig';

interface Props { meta: MetaResponse; providers: ProviderProfile[]; online: boolean | null; current: PublicGameInfo | null; again: boolean }

export function Setup({ meta, providers, online, current, again }: Props) {
  const [setup, setSetup] = useState(loadSetup);
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState<'game' | 'room' | null>(null);
  const [settings, setSettings] = useState(false);
  const [humanSeat, setHumanSeat] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState<number | null>(null);
  const preview = useRef<HTMLAudioElement | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const board = meta.boards.find((entry) => entry.id === setup.boardId) ?? meta.boards[0];
  const enabled = providers.filter((provider) => provider.enabled);
  const budget = enabled.filter((provider) => provider.tier === 'budget');
  const rules = { ...board.rules, ...setup.rules };
  const presentation = { ...DEFAULT_PRESENTATION, ...setup.presentation };
  const commentary = { ...DEFAULT_COMMENTARY, providerId: '', ...presentation.commentary };
  const commentaryProvider = enabled.find((entry) => entry.id === commentary.providerId) ?? enabled[0];
  const assignment = setup.roleAssignment;
  const valid = !assignment || assignmentValid(board.roles, assignment);
  const human = setup.seats.filter((seat) => seat.brain.kind === 'human');
  const unavailable = setup.seats.filter((seat) => seat.brain.kind === 'llm' && !enabled.some((entry) => `llm:${entry.id}` === brainValue(seat)));
  const invalidName = setup.seats.some((seat) => !seat.name.trim());

  useEffect(() => { saveSetup(setup); }, [setup]);
  useEffect(() => () => { previewRequest.current?.abort(); preview.current?.pause(); }, []);
  useEffect(() => {
    if (again) document.getElementById('setup')?.scrollIntoView();
  }, [again]);

  function updateSeat(seat: number, next: (value: SeatConfig) => SeatConfig) {
    setSetup((value) => ({ ...value, seats: value.seats.map((entry) => entry.seat === seat ? next(entry) : entry) }));
  }

  function choosePersona(seat: SeatConfig, id: string) {
    const persona = meta.personas.find((entry) => entry.id === id);
    if (!persona) return;
    updateSeat(seat.seat, (value) => ({
      ...value, personaId: id, name: persona.name, avatar: value.brain.kind === 'human' ? TRAVELER : persona.avatar, voice: persona.voice,
    }));
  }

  function setRule<K extends keyof RuleOptions>(key: K, value: RuleOptions[K]) {
    setSetup((previous) => ({ ...previous, rules: { ...previous.rules, [key]: value } }));
  }

  function massAssign(choice: string) {
    if (!choice) return;
    setSetup((value) => ({ ...value, seats: value.seats.map((seat) => chooseBrain(seat, choice, meta.personas, enabled)) }));
  }

  function battle(pool: ProviderProfile[]) {
    const roster = drawRoster(pool, setup.seats.length);
    if (!roster.length) return;
    setSetup((value) => ({ ...value, seats: value.seats.map((seat, index) =>
      chooseBrain(seat, `llm:${roster[index].id}`, meta.personas, enabled)) }));
  }

  function setCommentary(next: Partial<CommentaryOptions>) {
    setSetup((value) => ({ ...value, presentation: { ...value.presentation, commentary: { ...commentary, ...next } } }));
  }

  async function audition(id: number, voice: VoiceConfig, text: string) {
    previewRequest.current?.abort();
    preview.current?.pause();
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewing(id);
    try {
      const res = await api<{ audioUrl: string }>('/tts/preview', {
        ...json('POST', { voice, text }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (controller.signal.aborted) return;
      if (!res.audioUrl) throw new Error('语音服务暂未生成音频。');
      const audio = new Audio(res.audioUrl);
      preview.current = audio;
      await audio.play();
    } catch (error) { if (!controller.signal.aborted) toast(error instanceof DOMException ? '浏览器无法播放试听语音。' : errorText(error)); }
    finally { if (!controller.signal.aborted) setPreviewing(null); }
  }

  function requestStart(kind: 'game' | 'room') {
    if (current?.status === 'running') setReplacing(kind);
    else void begin(kind);
  }

  async function begin(kind: 'game' | 'room') {
    if (busy || !valid || unavailable.length || invalidName) return;
    setReplacing(null);
    setBusy(true);
    try {
      const request: CreateGameRequest = {
        boardId: setup.boardId, rules: setup.rules, roleAssignment: setup.roleAssignment, seed: setup.seed?.trim() || undefined,
        presentation: { ...presentation, commentary: commentary.enabled && commentaryProvider
          ? { ...commentary, providerId: commentaryProvider.id, maxChars: DEFAULT_COMMENTARY.maxChars } : undefined },
        seats: setup.seats.map((seat) => ({ ...chooseBrain(seat, brainValue(seat), meta.personas, enabled), name: seat.name.trim() })),
      };
      if (kind === 'room') {
        const { room } = await api<{ room: RoomInfo }>('/room', json('POST', { ...request, allowSpectators: setup.allowSpectators }));
        acceptRoom(room);
        window.location.hash = '#/room';
      } else {
        await api<CreateGameResponse>('/games', json('POST', request));
        window.location.hash = '#/table';
      }
    } catch (error) { toast(errorText(error)); }
    finally { setBusy(false); }
  }

  return <div className="setup">
    <div className="section-heading"><h2><MoonStar />选择板子</h2><span>当前 {board.playerCount} 人入席</span></div>
    <div className="board-grid">{meta.boards.map((entry) => <button key={entry.id} type="button"
      className="panel board-card" aria-pressed={entry.id === setup.boardId}
      onClick={() => { if (entry.id !== setup.boardId) setSetup(defaultSetup(entry, meta.personas)); }}>
      <div className="board-top"><strong>{entry.name.split(' · ')[0]}</strong><span>{entry.playerCount} 人</span></div>
      <p>{entry.tagline}</p>
      <div className="role-composition">{[...new Set(entry.roles)].map((role) => <span key={role}><RoleMark role={role} icon /><small>{entry.roles.filter((value) => value === role).length}</small></span>)}</div>
    </button>)}</div>
    <div className="section-heading roster-heading"><h2><Swords />布置席位</h2>
      <div className="setup-tools">
        <Select aria-label="全部设为某个模型" value="" onChange={(event) => massAssign(event.target.value)}><option value="">全部设为…</option>
          <option value="basic">脚本Bot·基础</option><option value="random">脚本Bot·随机</option>
          <ModelOptions providers={enabled} value={(entry) => `llm:${entry.id}`} /></Select>
        <Button onClick={() => battle(enabled)} disabled={!enabled.length} title="从所有已启用的模型里随机抽"><Dice5 size={16} />模型大乱斗</Button>
        {budget.length > 0 && budget.length < enabled.length &&
          <Button onClick={() => battle(budget)} title="只从标了“省钱”的模型里随机抽"><PiggyBank size={16} />省钱大乱斗</Button>}
        <Button onClick={() => setHumanSeat(human[0]?.seat ?? 1)}><UserRound size={16} />我来参战</Button>
        <Button onClick={() => setSetup(defaultSetup(board, meta.personas))}><RotateCcw size={16} />重置</Button>
      </div>
    </div>
    <div className="roster-grid">{setup.seats.map((seat) => {
      const persona = meta.personas.find((item) => item.id === seat.personaId);
      const profile = providers.find((item) => `llm:${item.id}` === brainValue(seat));
      const missing = seat.brain.kind === 'llm' && !profile?.enabled;
      return <article className="panel roster-card" key={seat.seat}>
        <header><img src={seat.avatar} alt="" /><div><small>{String(seat.seat).padStart(2, '0')} 座 · {seat.brain.kind === 'human' ? '旅人' : persona?.title ?? '村民'}</small>
          <input aria-label={`${seat.seat} 号座位姓名`} value={seat.name} maxLength={24}
            onChange={(event) => updateSeat(seat.seat, (value) => ({ ...value, name: event.target.value }))} />
        </div><Badge label={profile?.label ?? seat.modelLabel} color={profile?.color ?? seat.modelColor} /></header>
        <div className="roster-fields">
          <Field label="人设"><Select value={seat.personaId ?? ''} onChange={(event) => choosePersona(seat, event.target.value)}>
            {!seat.personaId && <option value="">旅人</option>}{meta.personas.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.title}</option>)}</Select></Field>
          <Field label="大脑"><Select value={brainValue(seat)} onChange={(event) => updateSeat(seat.seat, (value) => chooseBrain(value, event.target.value, meta.personas, enabled))}>
            <option value="basic">脚本Bot·基础</option><option value="random">脚本Bot·随机</option><option value="human">真人</option>
            {missing && <option value={brainValue(seat)}>模型不可用</option>}
            <ModelOptions providers={enabled} value={(entry) => `llm:${entry.id}`} /></Select></Field>
          <div className="roster-voice"><Field label="音色"><Select value={seat.voice.engine === 'none' ? '' : seat.voice.voiceId} onChange={(event) => updateSeat(seat.seat, (value) => ({
            ...value, voice: { ...value.voice, engine: event.target.value ? 'edge' : 'none', voiceId: event.target.value },
          }))}><option value="">不配音</option>
            {meta.voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name} · {voice.note}</option>)}</Select></Field>
          <Button className="icon-button" aria-label={`试听 ${seat.seat} 号音色`} title="试听音色"
            disabled={!meta.ttsAvailable || seat.voice.engine === 'none' || previewing === seat.seat} onClick={() => void audition(seat.seat, seat.voice, `我是 ${seat.seat} 号 ${seat.name}。月夜议会，现在开始。`)}><Volume2 /></Button></div>
          {assignment && <Field label="指定身份"><Select value={assignment[seat.seat - 1]} onChange={(event) => {
            const next = [...assignment];
            next[seat.seat - 1] = event.target.value as RoleId;
            setSetup((value) => ({ ...value, roleAssignment: next }));
          }}>{[...new Set(board.roles)].map((role) => <option key={role} value={role}>{ROLES[role].name}</option>)}</Select></Field>}
        </div>
      </article>;
    })}</div>
    <div className="panel setup-options">
      <button className="options-heading" type="button" aria-expanded={settings} onClick={() => setSettings((value) => !value)}><Settings2 size={18} />演出与规则 <span>{settings ? '收起' : '展开'}</span></button>
      {settings && <div className="option-grid">
        <Toggle checked={presentation.tts} onChange={(tts) => setSetup((value) => ({ ...value, presentation: { ...presentation, tts } }))}>语音播报</Toggle>
        <Toggle checked={presentation.voiceWolfChat} onChange={(voiceWolfChat) => setSetup((value) => ({ ...value, presentation: { ...presentation, voiceWolfChat } }))}>上帝视角朗读狼人夜聊</Toggle>
        <Toggle checked={rules.sheriff} onChange={(value) => setRule('sheriff', value)}>警长竞选</Toggle>
        <Toggle checked={rules.guardSaveConflict} onChange={(value) => setRule('guardSaveConflict', value)}>同守同救致死</Toggle>
        <Field label="演出速度"><input type="number" min=".5" max="3" step=".25" value={presentation.speed}
          onChange={(event) => setSetup((value) => ({ ...value, presentation: { ...presentation, speed: event.target.valueAsNumber || 1 } }))} /></Field>
        <Field label="发言字数上限"><input type="number" min="1" value={presentation.speechMaxChars}
          onChange={(event) => setSetup((value) => ({ ...value, presentation: { ...presentation, speechMaxChars: event.target.valueAsNumber || 1 } }))} /></Field>
        <Field label="女巫自救"><Select value={rules.witchSelfSave} onChange={(event) => setRule('witchSelfSave', event.target.value as RuleOptions['witchSelfSave'])}>
          <option value="never">全程不可</option><option value="first_night">仅首夜可</option><option value="always">全程可</option></Select></Field>
        <Field label="遗言夜数"><input type="number" min="0" value={rules.lastWordsNights} onChange={(event) => setRule('lastWordsNights', event.target.valueAsNumber || 0)} /></Field>
        <Field label="狼聊轮数"><input type="number" min="0" value={rules.wolfChatRounds} onChange={(event) => setRule('wolfChatRounds', event.target.valueAsNumber || 0)} /></Field>
        <Field label="随机种子"><input value={setup.seed ?? ''} placeholder="留空则自动生成" onChange={(event) => setSetup((value) => ({ ...value, seed: event.target.value }))} /></Field>
        <Toggle checked={setup.allowSpectators ?? true} onChange={(allowSpectators) => setSetup((value) => ({ ...value, allowSpectators }))}>允许访客旁观</Toggle>
        <Toggle checked={!!assignment} onChange={(enabled) => setSetup((value) => ({ ...value, roleAssignment: enabled ? [...board.roles] : undefined }))}><Clapperboard size={15} /> 导演模式</Toggle>
        <section className="commentary-options" aria-label="AI 解说设置">
          <Toggle checked={commentary.enabled && !!commentaryProvider} disabled={!commentaryProvider}
            onChange={(enabled) => setCommentary({ enabled })}>AI 解说</Toggle>
          {!commentaryProvider && <p className="muted">请先在 <a href="#/?tab=models">模型库</a> 启用一个模型档案。</p>}
          {commentary.enabled && commentaryProvider && <>
            <Field label="解说模型"><Select value={commentaryProvider.id}
              onChange={(event) => setCommentary({ providerId: event.target.value })}>
              <ModelOptions providers={enabled} value={(entry) => entry.id} />
            </Select></Field>
            <Field label="解说视角"><Select value={commentary.perspective}
              onChange={(event) => setCommentary({ perspective: event.target.value === 'public' ? 'public' : 'god' })}>
              <option value="god">上帝解说 · 点破身份</option><option value="public">公开解说 · 不剧透</option>
            </Select></Field>
            <div className="roster-voice"><Field label="解说音色"><Select value={commentary.voice.engine === 'none' ? '' : commentary.voice.voiceId}
              onChange={(event) => setCommentary({ voice: { ...commentary.voice, engine: event.target.value ? 'edge' : 'none', voiceId: event.target.value } })}>
              <option value="">不配音</option>{meta.voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name} · {voice.note}</option>)}
            </Select></Field>
            <Button className="icon-button" aria-label="试听解说音色" title="试听解说音色"
              disabled={!meta.ttsAvailable || commentary.voice.engine === 'none' || previewing === 0}
              onClick={() => void audition(0, commentary.voice, `我是${COMMENTATOR_NAME}。月夜议会，现在开始。`)}><Volume2 /></Button></div>
          </>}
        </section>
      </div>}
    </div>
    <div className="setup-footer">
      <div className="setup-validation" aria-live="polite">
        {assignment && <span className={valid ? '' : 'warning'}>{valid ? '指定身份符合板子构成' : '指定身份数量与板子构成不一致'}</span>}
        {!!unavailable.length && <span className="warning">请为 {unavailable.map((seat) => `${seat.seat} 号`).join('、')} 选择已启用的大脑。</span>}
        {invalidName && <span className="warning">每个座位都需要填写名字。</span>}
        {!assignment && !unavailable.length && !invalidName && <span>{human.length ? `${human.length} 位真人玩家` : '全员由模型或脚本 Bot 控制'}</span>}
      </div>
      {online === false ? <a className="button primary" href={`#/table?demo=1&board=${board.id}`}><CirclePlay size={19} />进入演示</a> :
        <div className="setup-start-actions">
          {!!human.length && <Button disabled={online !== true || busy || !valid || !!unavailable.length || invalidName}
            onClick={() => requestStart('room')}><Router size={18} />创建联机房间</Button>}
          <Button className="primary" disabled={online !== true || busy || !valid || !!unavailable.length || invalidName}
            onClick={() => requestStart('game')}><Swords size={18} />{busy ? '正在提交…' : '开始对局'}</Button>
        </div>}
    </div>
    {humanSeat !== null && <Dialog title="选择参战座位" onClose={() => setHumanSeat(null)}>
      <Field label="座位"><Select value={humanSeat} onChange={(event) => setHumanSeat(Number(event.target.value))}>
        {setup.seats.map((seat) => <option key={seat.seat} value={seat.seat}>{seat.seat} 号 · {seat.name}</option>)}</Select></Field>
      <footer><Button className="primary" onClick={() => {
        updateSeat(humanSeat, (seat) => chooseBrain(seat, 'human', meta.personas, enabled)); setHumanSeat(null);
      }}><Mars size={16} />在此入席</Button></footer>
    </Dialog>}
    {replacing && <Dialog title="已有对局进行中" onClose={() => setReplacing(null)}>
      <p>{replacing === 'room' ? '创建联机房间会结束当前对局，你也可以进入当前牌桌。' : '开始新对局会结束当前对局，你也可以进入当前牌桌。'}</p>
      <footer><a className="button" href="#/table">进入当前对局</a><Button className="primary" onClick={() => void begin(replacing)}>{replacing === 'room' ? '创建联机房间' : '开始新对局'}</Button></footer>
    </Dialog>}
  </div>;
}

/** 模型下拉的选项：标了价位的模型多于一档时按「省钱档 / 高配档 / 其他」分组 */
function ModelOptions({ providers, value }: { providers: ProviderProfile[]; value: (entry: ProviderProfile) => string }) {
  const groups = tierGroups(providers);
  const options = (entries: ProviderProfile[]) => entries.map((entry) => <option key={entry.id} value={value(entry)}>{entry.name}</option>);
  return groups.length > 1
    ? <>{groups.map(([title, entries]) => <optgroup key={title} label={title}>{options(entries)}</optgroup>)}</>
    : <>{options(providers)}</>;
}
