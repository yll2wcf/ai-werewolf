import type { ProviderProfile, ProviderTestResponse } from '@ww/shared';
import { Cpu, FlaskConical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, errorText, json } from '../app/api';
import { Badge } from '../table/Pieces';
import { Button, Dialog, Field, Select, Toggle } from '../ui/Controls';
import { toast } from '../ui/toast';

const types: Record<ProviderProfile['kind'], string> = {
  openai: 'OpenAI 兼容接口', anthropic: 'Anthropic 接口',
};

function newProfile(): ProviderProfile {
  return { id: `custom-${crypto.randomUUID()}`, name: '', kind: 'openai', model: '', label: '', color: '#d4a94a', enabled: false };
}

export function ModelLibrary({ providers, refresh, online }: {
  providers: ProviderProfile[]; refresh: () => Promise<void>; online: boolean | null;
}) {
  const [editing, setEditing] = useState<ProviderProfile | null>(null);
  const [deleting, setDeleting] = useState<ProviderProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ProviderTestResponse>>({});

  async function mutate(work: () => Promise<unknown>, message: string) {
    setBusy(true);
    try { await work(); await refresh(); toast(message, 'success'); }
    catch (error) { toast(errorText(error)); }
    finally { setBusy(false); }
  }

  async function test(id: string) {
    setTesting(id);
    try {
      const result = await api<ProviderTestResponse>(`/providers/${encodeURIComponent(id)}/test`, { method: 'POST', signal: AbortSignal.timeout(150000) });
      setResults((value) => ({ ...value, [id]: result }));
    } catch (error) { toast(errorText(error)); }
    finally { setTesting(null); }
  }

  function put(profile: ProviderProfile) {
    return api(`/providers/${encodeURIComponent(profile.id)}`, json('PUT', profile));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    void mutate(async () => { await put(editing); setEditing(null); }, '模型档案已保存');
  }

  return <section className="library">
    <div className="section-heading"><h2><Cpu />模型库</h2>
      <Button className="primary" disabled={online !== true} onClick={() => setEditing(newProfile())}><Plus size={17} />新增自定义模型</Button></div>
    {!providers.length && <div className="panel empty-state">{online === null ? '正在读取模型档案…' : online ? '模型库暂无档案。' : '连接服务端后可以管理模型档案。'}</div>}
    <div className="provider-grid">{providers.map((provider) => {
      const result = results[provider.id];
      return <article key={provider.id} className="panel provider-card">
        <div className="provider-top"><h3>{provider.name}{provider.tier && <small className={`tier-chip ${provider.tier}`}>{provider.tier === 'budget' ? '省钱' : '高配'}</small>}</h3><Badge label={provider.label} color={provider.color} /></div>
        <p>{types[provider.kind]}</p><code>{provider.model}</code>
        <Toggle checked={provider.enabled} disabled={busy || !online} onChange={(enabled) => void mutate(() => put({ ...provider, enabled }), enabled ? '模型已启用' : '模型已停用')}>启用档案</Toggle>
        <div className="provider-actions">
          <Button disabled={!!testing || !online} onClick={() => void test(provider.id)}><FlaskConical size={16} />{testing === provider.id ? '测试中…' : '测试'}</Button>
          <Button disabled={busy} onClick={() => setEditing({ ...provider })}><Pencil size={15} />编辑</Button>
          <Button className="icon-button" title="删除档案" aria-label={`删除 ${provider.name}`} disabled={busy} onClick={() => setDeleting(provider)}><Trash2 /></Button>
        </div>
        {result && <p className={result.ok ? 'test-result' : 'test-result warning'}>{result.ok ? '连接成功' : '连接失败'} · {Math.round(result.latencyMs)} 毫秒<br />{result.sample ?? result.error}</p>}
      </article>;
    })}</div>
    {editing && <Dialog title="编辑模型档案" onClose={() => { if (!busy) setEditing(null); }}>
      <ProviderForm value={editing} onChange={setEditing} onSubmit={save} busy={busy} />
    </Dialog>}
    {deleting && <Dialog title="删除模型档案" onClose={() => { if (!busy) setDeleting(null); }}>
      <p>确定删除「{deleting.name}」？引用它的座位需要重新选择大脑。</p>
      <footer><Button onClick={() => setDeleting(null)} disabled={busy}>取消</Button><Button className="danger" disabled={busy} onClick={() => {
        void mutate(async () => { await api(`/providers/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' }); setDeleting(null); }, '模型档案已删除');
      }}>删除</Button></footer>
    </Dialog>}
  </section>;
}

function ProviderForm({ value, onChange, onSubmit, busy }: {
  value: ProviderProfile; onChange: (value: ProviderProfile) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; busy: boolean;
}) {
  function patch<K extends keyof ProviderProfile>(key: K, next: ProviderProfile[K]) { onChange({ ...value, [key]: next }); }
  return <form onSubmit={onSubmit}>
    <div className="provider-form">
      <Field label="档案名称"><input required value={value.name} onChange={(event) => patch('name', event.target.value)} /></Field>
      <Field label="接口类型"><Select value={value.kind} onChange={(event) => {
        const kind = event.target.value as ProviderProfile['kind'];
        onChange({ ...value, kind });
      }}>{Object.entries(types).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></Field>
      <Field label="接口地址"><input type="url" value={value.baseURL ?? ''} onChange={(event) => patch('baseURL', event.target.value || undefined)} /></Field>
      <Field label="接口密钥"><input type="password" autoComplete="new-password" value={value.apiKey ?? ''}
        placeholder="输入新密钥" onChange={(event) => patch('apiKey', event.target.value)} />
        {value.apiKey?.includes('****') && <small className="muted">已保存 · {value.apiKey}</small>}</Field>
      <Field label="模型名"><input required value={value.model} onChange={(event) => patch('model', event.target.value)} /></Field>
      <Field label="徽章文字"><input required value={value.label} onChange={(event) => patch('label', event.target.value)} /></Field>
      <Field label="徽章颜色"><input type="color" value={/^#[\da-f]{6}$/i.test(value.color ?? '') ? value.color : '#d4a94a'} onChange={(event) => patch('color', event.target.value)} /></Field>
      <Field label="价位"><Select value={value.tier ?? ''} onChange={(event) => patch('tier', (event.target.value || undefined) as ProviderProfile['tier'])}>
        <option value="">不标注</option><option value="budget">省钱</option><option value="premium">高配</option></Select></Field>
      <Field label="温度"><input type="number" step=".05" value={value.temperature ?? ''} placeholder="使用默认温度" onChange={(event) => patch('temperature', event.target.value ? event.target.valueAsNumber : undefined)} /></Field>
      <Field label="JSON 模式"><Select value={value.jsonMode ?? ''} onChange={(event) => patch('jsonMode', (event.target.value || undefined) as ProviderProfile['jsonMode'])}>
        <option value="">默认</option><option value="none">仅提示词</option><option value="json_object">JSON 对象</option><option value="json_schema">JSON 结构约束</option>
      </Select></Field>
      <Field label="单次超时（毫秒）"><input type="number" min="1" value={value.timeoutMs ?? ''} placeholder="90000" onChange={(event) => patch('timeoutMs', event.target.value ? event.target.valueAsNumber : undefined)} /></Field>
      {value.kind === 'openai' && <ExtraBodyField key={value.id} value={value.extraBody} onChange={(extraBody) => patch('extraBody', extraBody)} />}
      <Toggle checked={value.enabled} onChange={(enabled) => patch('enabled', enabled)}>启用档案</Toggle>
    </div>
    <footer><Button type="submit" className="primary" disabled={busy}>{busy ? '保存中…' : '保存档案'}</Button></footer>
  </form>;
}

/** 各家私有的请求参数（比如调低思考量），原样追加到请求体里。填的不是 JSON 对象时拦住保存。 */
function ExtraBodyField({ value, onChange }: {
  value: ProviderProfile['extraBody']; onChange: (value: ProviderProfile['extraBody']) => void;
}) {
  const [text, setText] = useState(() => value && Object.keys(value).length ? JSON.stringify(value) : '');
  return <Field label="额外请求字段（JSON，可留空）">
    <input value={text} spellCheck={false} autoComplete="off" placeholder='例如 {"reasoning_effort":"low"}' onChange={(event) => {
      const input = event.target;
      setText(input.value);
      let parsed: unknown;
      try { parsed = input.value.trim() ? JSON.parse(input.value) : undefined; } catch { parsed = null; }
      const valid = parsed === undefined || (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed));
      input.setCustomValidity(valid ? '' : '请填写一个 JSON 对象，例如 {"reasoning_effort":"low"}；不需要就留空');
      if (valid) onChange(parsed as ProviderProfile['extraBody']);
    }} />
    <small className="muted">追加到每次请求里的厂商私有参数，常用来调低思考量、加快出话。</small>
  </Field>;
}
