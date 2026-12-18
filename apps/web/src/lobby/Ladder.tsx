import type { StatsResponse } from '@ww/shared';
import { Trophy } from 'lucide-react';
import { Button } from '../ui/Controls';
import { useResource } from './useResource';

function ratio(wins: number, games: number) { return games ? wins * 100 / games : 0; }
function format(wins: number, games: number) { return games ? `${ratio(wins, games).toFixed(1)}%` : '—'; }

export function Ladder() {
  const { data, error, refresh } = useResource<StatsResponse>('/stats');
  const models = [...(data?.models ?? [])].sort((a, b) => ratio(b.wins, b.games) - ratio(a.wins, a.games) || b.games - a.games);
  return <section className="library">
    <div className="section-heading"><h2><Trophy />模型天梯</h2><span>{data ? `${data.totalGames} 局已结算` : ''}</span></div>
    {!models.length ? <div className="panel empty-state">{error ?? (data ? '结算首局后即可查看天梯。' : '正在读取天梯…')}
      {error && <Button onClick={refresh}>重试</Button>}</div> : <div className="panel ladder-wrap">
      <table className="ladder"><thead><tr>{['名次', '模型', '总胜率', '狼人胜率', '好人胜率', '场次', '代打次数'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{models.map((model, index) => <tr key={model.label}><td>{index + 1}</td><th scope="row">{model.label}</th>
          <td><div className="win-cell"><span className="win-track"><i style={{ width: `${ratio(model.wins, model.games)}%` }} /></span>{format(model.wins, model.games)}</div></td>
          <td>{format(model.wolfWins, model.wolfGames)}</td><td>{format(model.goodWins, model.goodGames)}</td><td>{model.games}</td><td>{model.fallbacks}</td>
        </tr>)}</tbody></table>
    </div>}
  </section>;
}
