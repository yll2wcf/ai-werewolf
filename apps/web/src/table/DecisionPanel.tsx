import type { DecisionRequest, DecisionResponse, PublicGameInfo } from '@ww/shared';
import { AlarmClock, Mic, MicOff, PawPrint } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { candidatesFor, useTable, type Pending } from '../store/table';
import type { EventSource } from '../sources/source';
import { Button, Dialog, Select, Toggle } from '../ui/Controls';
import { toast } from '../ui/toast';
import { Avatar } from './Pieces';
import { decisionLabels, numberSeat, speechLabels, voteLabels } from './labels';
import './decision.css';

interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
const skipLabels = {
  wolf_kill: '空刀', guard_protect: '空守', vote: '弃票', hunter_shoot: '不开枪', badge_pass: '撕毁警徽',
};

function formatTitle(request: DecisionRequest) {
  if (request.kind === 'speech') return speechLabels[request.context];
  if (request.kind === 'vote') return voteLabels[request.context];
  return decisionLabels[request.kind];
}

export function DecisionPanel({ game, pending, source }: { game: PublicGameInfo; pending: Pending; source: EventSource }) {
  const { request, deadline } = pending;
  const first = useRef(Math.max(1, deadline - Date.now()));
  const [remaining, setRemaining] = useState(first.current);
  const [text, setText] = useState('');
  const [save, setSave] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [listening, setListening] = useState(false);
  const selected = useTable((state) => state.selected);
  const recognition = useRef<Recognition | null>(null);
  const SpeechRecognition = (window as Window & { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;
  const limit = request.kind === 'speech' ? request.maxChars : 600;
  const shorten = (value: string) => Array.from(value).slice(0, limit).join('');
  const expired = remaining <= 0;
  const targets = candidatesFor(request);

  useEffect(() => {
    const timer = setInterval(() => setRemaining(Math.max(0, deadline - Date.now())), 100);
    return () => clearInterval(timer);
  }, [deadline]);

  useEffect(() => () => {
    if (!recognition.current) return;
    recognition.current.onresult = recognition.current.onend = recognition.current.onerror = null;
    recognition.current.abort();
  }, []);

  function submit(response: DecisionResponse) {
    if (!source.submit?.(request.id, response)) toast('决策未提交，对局连接或倒计时已结束。');
  }

  function record() {
    if (!SpeechRecognition) return;
    if (listening) { recognition.current?.stop(); return; }
    try {
      const listener = recognition.current = new SpeechRecognition();
      listener.lang = 'zh-CN';
      listener.interimResults = false;
      listener.onresult = ({ results }) => setText((current) => shorten(current + Array.from(results, (result) => result[0]?.transcript ?? '').join('')));
      listener.onend = () => setListening(false);
      listener.onerror = () => { setListening(false); toast('语音识别未完成，请检查麦克风权限。'); };
      listener.start();
      setListening(true);
    } catch { toast('当前浏览器无法启动语音识别。'); }
  }

  const speaker = request.kind === 'speech' || request.kind === 'wolf_chat';
  const targetDecision = !speaker && request.kind !== 'witch_act' && 'candidates' in request && request.kind !== 'sheriff_withdraw';
  const useSave = save && selected === null;
  const progress = remaining / first.current;

  return <motion.section className="panel decision-panel" aria-label="真人决策" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
    <header><div><small>{request.seat} 号 · 轮到你行动</small><h2>{formatTitle(request)}</h2></div>
      <div className="countdown" aria-label={`剩余 ${Math.ceil(remaining / 1000)} 秒`}>
        <svg viewBox="0 0 48 48" aria-hidden><circle cx="24" cy="24" r="21" fill="none" stroke="#625041" strokeWidth="2" />
          <circle cx="24" cy="24" r="21" fill="none" stroke={remaining < 5000 ? '#f18c73' : '#f1c984'} strokeWidth="3"
            pathLength="1" strokeDasharray={`${progress} 1`} transform="rotate(-90 24 24)" /></svg>
        <span>{Math.ceil(remaining / 1000)}</span></div>
    </header>
    {expired && <p className="decision-expired"><AlarmClock size={17} />等待系统处理超时决策…</p>}
    {!expired && <>
      {speaker && <div className="speech-input">
        <textarea aria-label={request.kind === 'wolf_chat' ? '狼人夜聊内容' : '发言内容'} value={text} onChange={(event) => setText(shorten(event.target.value))} rows={3}
          placeholder={request.kind === 'wolf_chat' ? '和狼队友说说你的计划…' : '输入你想说的话…'} />
        <div className="speech-input-row">
          <span>{Array.from(text).length} / {limit} 字</span>
          {!!SpeechRecognition && request.kind === 'speech' && <Button className="icon-button" aria-pressed={listening} aria-label={listening ? '停止语音输入' : '开始语音输入'}
            onClick={record}>{listening ? <MicOff /> : <Mic />}</Button>}
          {request.kind === 'wolf_chat' && <label className="chat-target">建议刀口
            <Select value={selected ?? ''} onChange={(event) => useTable.setState({ selected: event.target.value ? Number(event.target.value) : null })}>
              <option value="">暂不建议</option>{targets.map((target) => <option value={target} key={target}>{numberSeat(target)}</option>)}</Select></label>}
          {request.kind === 'speech' && request.canExplode && <Button className="danger" onClick={() => setConfirm(true)}><PawPrint size={16} />自爆</Button>}
          {request.kind === 'speech' && <Button onClick={() => submit({ speech: '过。' })}>过</Button>}
          <Button className="primary" disabled={!text.trim()} onClick={() => submit(request.kind === 'wolf_chat' ? { speech: text.trim(), target: selected } : { speech: text.trim() })}>发言</Button>
        </div>
      </div>}
      {(targetDecision || request.kind === 'witch_act') && <>
        {request.kind === 'witch_act' && <div className="witch-input"><span>{request.victim == null ? '今晚未获知刀口' : `今晚刀口是 ${numberSeat(request.victim)}`}</span>
          <Toggle disabled={!request.canSave} checked={useSave} onChange={(next) => {
            setSave(next);
            if (next) useTable.setState({ selected: null });
          }}>使用解药</Toggle>{request.canPoison && <span>选择毒药目标</span>}</div>}
        {!!targets.length && <div className="decision-targets">{targets.map((seat) => {
          const config = game.seats.find((entry) => entry.seat === seat);
          return <button type="button" className="target-button" key={seat} aria-label={`选择目标 ${seat} 号 ${config?.name ?? ''}`} aria-pressed={selected === seat}
            onClick={() => { setSave(false); useTable.setState({ selected: selected === seat ? null : seat }); }}>
            <Avatar seat={config} /><span>{numberSeat(seat)}</span></button>;
        })}</div>}
        <div className="decision-actions">
          {request.kind in skipLabels && <Button onClick={() => submit({ target: null })}>{skipLabels[request.kind as keyof typeof skipLabels]}</Button>}
          {request.kind === 'witch_act' && selected != null && <Button onClick={() => { setSave(false); useTable.setState({ selected: null }); }}>取消用毒</Button>}
          <Button className="primary" disabled={request.kind !== 'witch_act' && selected == null}
            onClick={() => submit(request.kind === 'witch_act' ? { save: useSave, poison: useSave ? null : selected } : { target: selected })}>
            {request.kind === 'witch_act' && !useSave && selected == null ? '确认不用药' : '提交'}
          </Button>
        </div>
      </>}
      {request.kind === 'sheriff_run' && <div className="decision-actions"><Button onClick={() => submit({ run: false })}>不上警</Button>
        <Button className="primary" onClick={() => submit({ run: true })}>上警</Button></div>}
      {request.kind === 'sheriff_withdraw' && <div className="decision-actions"><Button onClick={() => submit({ withdraw: true })}>退水</Button>
        <Button className="primary" onClick={() => submit({ withdraw: false })}>留在警上</Button></div>}
      {request.kind === 'speech_order' && <div className="decision-actions"><Button onClick={() => submit({ direction: 'asc' })}>警左 · 递增</Button>
        <Button className="primary" onClick={() => submit({ direction: 'desc' })}>警右 · 递减</Button></div>}
    </>}
    {confirm && !expired && <Dialog title="确认自爆" onClose={() => setConfirm(false)}>
      <p>自爆会亮出你的狼人身份并立即出局。</p>
      <footer><Button onClick={() => setConfirm(false)}>取消</Button><Button className="danger" onClick={() => submit({ explode: true, speech: '' })}>确认自爆</Button></footer>
    </Dialog>}
  </motion.section>;
}
