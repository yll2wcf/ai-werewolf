import type { GameEvent } from '@ww/shared';
import { create } from 'zustand';
import { useCommentaryPreference } from '../table/commentaryPreference';
import { toast } from '../ui/toast';
import { elapsed, useTable, type TableStore } from '../store/table';

type Track = 'night' | 'day' | 'bell' | 'gavel' | 'heartbeat' | 'cards' | 'claw' | 'gunshot';
type Channel = 'master' | 'voice' | 'ambient' | 'effects';
const names: Track[] = ['night', 'day', 'bell', 'gavel', 'heartbeat', 'cards', 'claw', 'gunshot'];
type Volumes = Record<Channel, number> & { muted: boolean; demoSpeech: boolean };

const defaults: Volumes = { master: .8, voice: 1, ambient: .28, effects: .65, muted: false, demoSpeech: false };
function savedVolume(): Volumes {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem('ww.volume.v1') ?? '{}') }; }
  catch { return defaults; }
}

export const useMix = create<Volumes & { blocked: boolean; unlocked: boolean }>(() => ({ ...savedVolume(), blocked: false, unlocked: false }));

export function setVolume(next: Partial<Volumes>) {
  useMix.setState(next);
  const { master, voice, ambient, effects, muted, demoSpeech } = useMix.getState();
  try { localStorage.setItem('ww.volume.v1', JSON.stringify({ master, voice, ambient, effects, muted, demoSpeech })); }
  catch { /* 存储不可用时仍保留当前会话音量。 */ }
}

function cue(event: GameEvent): Track | undefined {
  switch (event.type) {
    case 'phase': return event.phase === 'night' ? 'heartbeat' : event.phase === 'vote' ? 'gavel' : 'bell';
    case 'vote': return 'gavel';
    case 'badge':
    case 'sheriff_result':
    case 'game_over': return 'bell';
    case 'deal':
    case 'role_reveal':
    case 'idiot_reveal': return 'cards';
    case 'wolf_kill':
    case 'death':
    case 'self_explode': return 'claw';
    case 'hunter_shot': return event.target == null ? undefined : 'gunshot';
    case 'night_result': return event.deaths.length ? 'heartbeat' : 'bell';
  }
}

export class Mixer {
  private context?: AudioContext;
  private ambientGain?: GainNode;
  private effectsGain?: GainNode;
  private ambience?: AudioBufferSourceNode;
  private buffers = new Map<Track, AudioBuffer>();
  private ambienceName?: Track;
  private noise?: AudioBuffer;
  private dayPad?: AudioBuffer;
  private voice?: HTMLAudioElement;
  private voiceActive = false;
  private speaking?: SpeechSynthesisUtterance;
  private scene?: number;
  private voiceRevision?: number;
  private sceneBeforeCommentary?: number;
  private readonly unsubCommentary: () => void;
  private skipped?: number;
  private unsubTable: () => void;
  private unsubMix: () => void;
  private closed = false;
  private contextUnavailable = false;

  constructor(private readonly demo: boolean) {
    this.unsubTable = useTable.subscribe((state) => this.update(state));
    this.unsubCommentary = useCommentaryPreference.subscribe(() => this.update(useTable.getState()));
    this.unsubMix = useMix.subscribe(() => this.update(useTable.getState()));
    const state = useTable.getState();
    useMix.setState({ blocked: false, unlocked: false });
    this.update(state);
  }

  async unlock() {
    if (!this.context && !this.contextUnavailable) {
      try {
        const context = this.context = new AudioContext();
        this.ambientGain = context.createGain();
        this.effectsGain = context.createGain();
        this.ambientGain.connect(context.destination);
        this.effectsGain.connect(context.destination);
        this.noise = this.makeNoise(context, 4, .93);
        this.dayPad = this.makeDayPad(context);
        void this.probe(context);
      } catch { this.contextUnavailable = true; }
    }
    const resume = this.context?.resume().catch(() => undefined);
    useMix.setState({ blocked: false, unlocked: true });
    await resume;
    if (!this.closed) this.mix();
  }

  private async probe(context: AudioContext) {
    await Promise.all(names.map(async (name) => {
      try {
        const url = `/assets/audio/${name}.mp3`;
        const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3500) });
        const type = response.headers.get('content-type') ?? '';
        if (!response.ok || !type.toLowerCase().startsWith('audio/')) return;
        const file = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!file.ok) return;
        const buffer = await context.decodeAudioData(await file.arrayBuffer());
        if (this.closed) return;
        this.buffers.set(name, buffer);
        if (this.ambienceName === name) this.startAmbience(name, true);
      } catch { /* 找不到可用文件时延用合成音。 */ }
    }));
  }

  private makeNoise(context: AudioContext, seconds: number, inertia: number) {
    const buffer = context.createBuffer(1, Math.round(context.sampleRate * seconds), context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = last * inertia + (Math.random() * 2 - 1) * (1 - inertia);
      data[i] = last;
    }
    return buffer;
  }

  private makeDayPad(context: AudioContext) {
    const buffer = this.makeNoise(context, 8, .98);
    const data = buffer.getChannelData(0);
    const cycle = 2 * Math.PI / context.sampleRate;
    for (let index = 0; index < data.length; index++) {
      const beat = .75 + .25 * Math.sin(index * cycle * .25);
      data[index] = data[index] * .4 + beat * (
        .052 * Math.sin(index * cycle * 110) + .021 * Math.sin(index * cycle * 164.75) +
        .013 * Math.sin(index * cycle * 220)
      );
    }
    return buffer;
  }

  private startAmbience(name: Track, replace = false) {
    const context = this.context;
    if (!context || !this.ambientGain || (!replace && this.ambienceName === name)) return;
    const old = this.ambience;
    const now = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const file = this.buffers.get(name);
    source.buffer = file ?? (name === 'day' ? this.dayPad! : this.noise!);
    source.loop = true;
    filter.type = 'lowpass';
    filter.frequency.value = file ? 18000 : name === 'night' ? 340 : 230;
    source.connect(filter).connect(gain).connect(this.ambientGain);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(file ? .8 : name === 'night' ? .48 : .27, now + .65);
    source.start();
    if (old) {
      const oldGain = this.ambienceEnvelope;
      oldGain?.gain.cancelScheduledValues(now);
      oldGain?.gain.setTargetAtTime(0, now, .12);
      old.stop(now + .65);
    }
    this.ambience = source;
    this.ambienceEnvelope = gain;
    this.ambienceName = name;
  }

  private ambienceEnvelope?: GainNode;

  private effect(name: Track) {
    const context = this.context;
    const out = this.effectsGain;
    if (!context || !out || context.state !== 'running') return;
    const file = this.buffers.get(name);
    if (file) {
      const source = context.createBufferSource();
      source.buffer = file;
      source.connect(out);
      source.start();
      return;
    }
    const now = context.currentTime;
    const note = (frequency: number, end: number, amplitude: number, duration: number, offset = 0) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + offset;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
      gain.gain.setValueAtTime(.001, start);
      gain.gain.exponentialRampToValueAtTime(amplitude, start + .016);
      gain.gain.exponentialRampToValueAtTime(.001, start + duration);
      oscillator.connect(gain).connect(out);
      oscillator.start(start);
      oscillator.stop(start + duration);
    };
    const texture = (frequency: number, amplitude: number, duration: number) => {
      const noise = context.createBufferSource();
      noise.buffer = this.makeNoise(context, duration, .06);
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(frequency, now);
      filter.frequency.exponentialRampToValueAtTime(frequency / 4, now + duration);
      const gain = context.createGain();
      gain.gain.setValueAtTime(amplitude, now);
      gain.gain.exponentialRampToValueAtTime(.001, now + duration);
      noise.connect(filter).connect(gain).connect(out);
      noise.start();
    };
    switch (name) {
      case 'bell': note(514, 510, .13, 1.2); note(1031, 1027, .04, .72); break;
      case 'heartbeat': note(90, 42, .22, .29); note(82, 36, .15, .25, .23); break;
      case 'gavel': note(240, 75, .23, .23); texture(1100, .2, .16); break;
      case 'cards': texture(4300, .17, .23); break;
      case 'claw': texture(2800, .3, .45); note(104, 48, .13, .52); break;
      case 'gunshot': texture(2300, .55, .34); note(92, 34, .24, .36); break;
    }
  }

  private mix() {
    const { master, voice, effects, ambient, muted } = useMix.getState();
    const base = muted ? 0 : master;
    if (this.voice) this.voice.volume = base * voice;
    const now = this.context?.currentTime ?? 0;
    this.ambientGain?.gain.setTargetAtTime(base * ambient * (this.voiceActive ? .2 : 1), now, .12);
    this.effectsGain?.gain.setTargetAtTime(base * effects, now, .08);
  }

  private voiceCue(state: TableStore) {
    if (state.commentary) {
      if (useCommentaryPreference.getState().enabled) return { ...state.commentary, event: undefined };
      return;
    }
    const scene = state.scene;
    if (scene?.animate && scene.revision !== this.sceneBeforeCommentary) return { ...scene, clock: state.clock };
  }

  private playVoice(state: TableStore, current: NonNullable<ReturnType<Mixer['voiceCue']>>) {
    const position = elapsed(current.clock, state.playback) / 1000;
    const mix = useMix.getState();
    if (this.skipped === current.revision || !Number.isFinite(position)) return;
    if (current.media.durationMs > 0 && position * 1000 >= current.media.durationMs) return;
    if (current.media.audioUrl) {
      if (!this.voice) {
        const player = this.voice = new Audio(current.media.audioUrl);
        player.preload = 'auto';
        if (position > .04) player.currentTime = position;
        player.onplaying = () => { this.voiceActive = true; this.mix(); };
        player.onended = player.onpause = () => { this.voiceActive = false; this.mix(); };
        player.onerror = () => {
          this.voiceActive = false;
          this.mix();
          if (!current.event) toast('解说语音加载失败，仍可阅读字幕。');
        };
      }
      const player = this.voice;
      player.playbackRate = state.playback.speed;
      this.mix();
      if (player.paused && !player.ended && !player.error && (!mix.blocked || mix.unlocked)) {
        void player.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NotAllowedError' && !useMix.getState().blocked) {
            useMix.setState({ blocked: true, unlocked: false });
          }
        });
      }
      return;
    }
    const event = current.event;
    if (event && this.demo && mix.demoSpeech && mix.unlocked && !this.speaking && position < .7 &&
      'speechSynthesis' in window && (event.type === 'speech' || event.type === 'narrate' || event.type === 'wolf_chat')) {
      const utterance = this.speaking = new SpeechSynthesisUtterance(event.text);
      utterance.lang = 'zh-CN';
      utterance.rate = Math.min(2, state.playback.speed);
      utterance.volume = mix.master * mix.voice;
      utterance.onend = utterance.onerror = () => { this.voiceActive = false; this.mix(); };
      this.voiceActive = true;
      this.mix();
      window.speechSynthesis.speak(utterance);
    }
  }

  private update(state: TableStore) {
    const scene = state.scene;
    if (this.scene !== scene?.revision) {
      this.scene = scene?.revision;
      const sound = scene?.animate && cue(scene.event);
      if (sound && !state.playback.paused) this.effect(sound);
    }
    if (state.commentary) this.sceneBeforeCommentary = scene?.revision;
    const current = this.voiceCue(state);
    if (this.voiceRevision !== current?.revision) {
      this.stopVoice();
      this.voiceRevision = current?.revision;
    }
    if (state.game) this.startAmbience(state.table.phase === 'night' || state.table.phase === 'setup' ? 'night' : 'day');
    const { muted, demoSpeech } = useMix.getState();
    if (state.playback.paused || muted) {
      this.voice?.pause();
      if (this.speaking && 'speechSynthesis' in window) window.speechSynthesis.pause();
    } else {
      if (this.speaking && 'speechSynthesis' in window) {
        if (demoSpeech) window.speechSynthesis.resume();
        else this.stopVoice();
      }
      if (current) this.playVoice(state, current);
    }
    this.mix();
  }

  audioPosition(revision: number): number | undefined {
    if (this.voiceRevision !== revision || !this.voice || this.voice.error || this.voice.paused && !this.voice.currentTime) return;
    return this.voice.currentTime * 1000;
  }

  skip() { this.skipped = this.voiceRevision; this.stopVoice(); }

  private stopVoice() {
    if (this.voice) {
      this.voice.onplaying = this.voice.onended = this.voice.onpause = this.voice.onerror = null;
      this.voice.pause();
      this.voice.removeAttribute('src');
      this.voice.load();
      this.voice = undefined;
    }
    if (this.speaking) {
      this.speaking.onend = this.speaking.onerror = null;
      window.speechSynthesis.cancel();
      this.speaking = undefined;
    }
    this.voiceActive = false;
    this.mix();
  }

  dispose() {
    this.closed = true;
    this.unsubTable();
    this.unsubMix();
    this.unsubCommentary();
    this.stopVoice();
    void this.context?.close().catch(() => undefined);
  }
}
