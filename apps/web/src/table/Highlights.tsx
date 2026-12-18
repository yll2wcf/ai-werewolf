import { buildTimeline, ExportError, formatExport, type DirectorView } from '@ww/director';
import type { ExportFormat, Highlight, PublicGameInfo, ReplayFile, Timebase } from '@ww/shared';
import { Download, Film, Star, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTable } from '../store/table';
import { Button, Field, Select } from '../ui/Controls';
import { toast } from '../ui/toast';
import { highlightLabels } from './highlightModel';
import { Avatar } from './Pieces';

const exports: { format: ExportFormat; label: string; detail: string }[] = [
  { format: 'chapters', label: '章节文本', detail: '粘贴到 B 站或 YouTube 的视频简介。' },
  { format: 'csv', label: '片段清单 CSV', detail: '在表格中查看每段起止时间和评分。' },
  { format: 'srt', label: '片段标记 SRT', detail: '导入剪映、Premiere 或达芬奇作剪辑标记。' },
  { format: 'subtitles', label: '全程字幕 SRT', detail: '导出发言、旁白和解说的逐句字幕。' },
];

function clock(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function HighlightStars({ score, single = false }: { score: Highlight['score']; single?: boolean }) {
  return <span className="highlight-stars" aria-label={`评分 ${score} / 5`}>
    {single ? <><Star size={14} fill="currentColor" />{score}</> : Array.from({ length: 5 }, (_, index) =>
      <Star aria-hidden key={index} size={13} fill={index < score ? 'currentColor' : 'none'} />)}
  </span>;
}

function ExportControls({ replay, view }: { replay: ReplayFile; view: DirectorView }) {
  const [timebase, setTimebase] = useState<Timebase>('replay');
  const hasLive = replay.airedAt !== undefined;
  function download(format: ExportFormat) {
    try {
      const { filename, mime, text } = formatExport(format, { replay, timebase, view });
      const url = URL.createObjectURL(new Blob([text], { type: mime }));
      const link = document.createElement('a');
      link.download = filename;
      link.href = url;
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) { toast(error instanceof ExportError ? error.message : '无法导出文件，请重试。'); }
  }
  return <footer className="highlight-export">
    <h3><Download size={18} />导出</h3>
    <Field label="时间基准"><Select value={timebase} onChange={(event) => setTimebase(event.target.value === 'live' ? 'live' : 'replay')}>
      <option value="replay">回放时间线</option><option value="live" disabled={!hasLive}>直播时刻</option>
    </Select></Field>
    {!hasLive && <p className="muted">此回放没有直播时刻记录。</p>}
    <div className="export-formats">{exports.map(({ format, label, detail }) => <div key={format}>
      <Button onClick={() => download(format)}>{label}</Button><small>{detail}</small>
    </div>)}</div>
  </footer>;
}

export function HighlightsDrawer({ replay, highlights, game, view, onSeek, onClose }: {
  replay: ReplayFile; highlights: readonly Highlight[]; game: PublicGameInfo; view: DirectorView;
  onSeek: (highlight: Highlight) => void; onClose: () => void;
}) {
  const current = useTable((state) => state.commentary?.line.afterSeq ?? state.table.seq);
  const active = useRef<HTMLButtonElement>(null);
  const clips = useMemo(() => {
    const events = (buildTimeline(replay, { timebase: 'replay', view }) ?? []).filter((span) => span.commentaryId === undefined);
    return highlights.flatMap((highlight) => {
      const first = events.find((span) => span.seq >= highlight.startSeq);
      return first && first.seq <= highlight.endSeq ? [{ highlight, start: first.startMs }] : [];
    }).sort((a, b) => a.highlight.startSeq - b.highlight.startSeq);
  }, [replay, highlights, view]);
  const activeId = clips.findLast(({ highlight }) => highlight.startSeq <= current && current <= highlight.endSeq)?.highlight.id;
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }); }, [activeId]);

  return <motion.aside className="panel drawer drawer-highlights" aria-label="名场面" initial={{ x: 24, opacity: 0 }}
    animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0 }} transition={{ duration: .19 }}>
    <header><h2><Film size={21} />名场面</h2><Button className="icon-button" aria-label="关闭名场面" onClick={onClose}><X /></Button></header>
    <div className="drawer-scroll highlight-list">
      {!clips.length && <p className="muted">此视角暂无可播放的名场面。</p>}
      {clips.map(({ highlight, start }) => <button type="button" key={highlight.id} className="highlight-row"
        ref={highlight.id === activeId ? active : undefined} aria-current={highlight.id === activeId ? 'true' : undefined}
        aria-label={`${clock(start)} · ${highlight.title}`} onClick={() => onSeek(highlight)}>
        <span className="highlight-meta"><time>{clock(start)}</time><HighlightStars score={highlight.score} />
          <span className="highlight-kind">{highlightLabels[highlight.kind]}</span></span>
        <strong>{highlight.title}</strong><span className="highlight-detail">{highlight.detail}</span>
        {!!highlight.seats.length && <span className="highlight-avatars">{highlight.seats.map((seat) => {
          const entry = game.seats.find((item) => item.seat === seat);
          return <span key={seat} title={`${seat} 号 · ${entry?.name ?? '未知座位'}`}><Avatar seat={entry} />{seat}</span>;
        })}</span>}
      </button>)}
    </div>
    <ExportControls replay={replay} view={view} />
  </motion.aside>;
}

export function SettlementHighlights({ highlights, gameId, onSeek, guest, view, replayReady }: {
  highlights: readonly Highlight[]; gameId: string; onSeek?: (highlight: Highlight) => void; guest: boolean; view: DirectorView; replayReady: boolean;
}) {
  const chosen = [...highlights].sort((a, b) => b.score - a.score || b.startSeq - a.startSeq || b.endSeq - a.endSeq).slice(0, 3);
  if (!chosen.length) return null;
  return <div className="settlement-highlights"><h3>本局名场面</h3>
    {chosen.map((highlight) => {
      const label = <><HighlightStars score={highlight.score} single /><span>{highlight.title}</span></>;
      if (guest) return <span className="settlement-highlight" key={highlight.id}>{label}</span>;
      if (onSeek) return <Button className="settlement-highlight" key={highlight.id} onClick={() => onSeek(highlight)}>{label}</Button>;
      if (!replayReady) return <Button disabled title="终局演出结束后可查看回放" className="settlement-highlight"
        key={highlight.id}>{label}</Button>;
      return <a className="button settlement-highlight" key={highlight.id}
        href={`#/replay/${encodeURIComponent(gameId)}?highlights=1&at=${highlight.startSeq}${view === 'audience' ? '&view=audience' : ''}`}>{label}</a>;
    })}
  </div>;
}
