import type { ReplaySummary } from '@ww/shared';
import { BookOpen, Play } from 'lucide-react';
import { winnerLabels } from '../table/labels';
import { Badge, RoleMark } from '../table/Pieces';
import { Button } from '../ui/Controls';
import { useResource } from './useResource';

export function ReplayLibrary() {
  const { data, error, refresh } = useResource<ReplaySummary[]>('/replays');
  return <section className="library">
    <div className="section-heading"><h2><BookOpen />对局回放</h2><span>{data ? `${data.length} 局记录` : ''}</span></div>
    {!data?.length && <div className="panel empty-state">
      {error ?? (data ? '暂无对局回放。' : '正在读取回放…')}{error && <Button onClick={refresh}>重试</Button>}
    </div>}
    <div className="replay-library">{data?.map((replay) => <article className="panel replay-entry" key={replay.gameId}>
      <header><div><time dateTime={replay.createdAt}>{new Date(replay.createdAt).toLocaleString('zh-CN', { hour12: false })}</time>
        <h3>{replay.boardName}</h3></div>
        <div><span>{replay.winner ? winnerLabels[replay.winner] : '对局中止'} · {replay.days} 天</span>
          <a className="button" href={`#/replay/${encodeURIComponent(replay.gameId)}`}><Play size={15} />播放回放</a></div></header>
      <div className="replay-roster">{replay.seats.map((seat) => <div key={seat.seat}>
        {seat.role && <RoleMark role={seat.role} />}<span>{seat.seat} · {seat.name}</span><Badge label={seat.modelLabel} />
      </div>)}</div>
    </article>)}</div>
  </section>;
}
