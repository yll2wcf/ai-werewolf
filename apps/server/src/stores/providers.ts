import type { ProviderProfile } from '@ww/shared';
import { readJson, writeJson } from './json';

type ProfileTuple = [id: string, model: string, label: string, color: string];

const TEMPLATES: [...ProfileTuple, baseURL: string][] = [
  ['deepseek', 'deepseek-chat', 'DeepSeek', '#4d6bfe', 'https://api.deepseek.com/v1'],
  ['qwen', 'qwen-plus', '通义千问', '#615ced', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
  ['kimi', 'moonshot-v1-32k', 'Kimi', '#8294a9', 'https://api.moonshot.cn/v1'],
  ['glm', 'glm-4.7', '智谱 GLM', '#536bff', 'https://open.bigmodel.cn/api/paas/v4'],
  ['doubao', 'doubao-seed-1-6-250615', '豆包', '#48a7ff', 'https://ark.cn-beijing.volces.com/api/v3'],
  ['gemini', 'gemini-2.5-flash', 'Gemini', '#4285f4', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  ['openai', 'gpt-5-mini', 'OpenAI', '#19c37d', 'https://api.openai.com/v1'],
  ['claude', 'claude-sonnet-4-5', 'Claude', '#d97757', 'https://api.anthropic.com'],
  ['ollama', 'qwen3:8b', 'Ollama 本地', '#69798c', 'http://127.0.0.1:11434/v1'],
];

function defaults(): ProviderProfile[] {
  return TEMPLATES.map(([id, model, label, color, baseURL]): ProviderProfile => ({
    id, model, label, color, baseURL, name: label,
    kind: id === 'claude' ? 'anthropic' : 'openai', enabled: false, apiKey: '',
  }));
}

export function maskKey(key?: string): string {
  return key ? 'sk-****' + key.slice(-4) : '';
}

export function publicProvider(profile: ProviderProfile): ProviderProfile {
  return { ...profile, apiKey: maskKey(profile.apiKey) };
}

export function redactKey(text: string | undefined, key?: string): string | undefined {
  return key && text ? text.replaceAll(key, '[密钥已隐藏]') : text;
}

export class ProviderStore {
  private updates = Promise.resolve();

  private constructor(private readonly path: string, private profiles: ProviderProfile[]) {}

  static async open(path: string): Promise<ProviderStore> {
    const saved = await readJson<ProviderProfile[]>(path);
    if (saved) {
      if (!Array.isArray(saved)) throw new Error('模型库文件必须包含档案数组');
      return new ProviderStore(path, saved);
    }
    const profiles = defaults();
    await writeJson(path, profiles);
    return new ProviderStore(path, profiles);
  }

  list(): ProviderProfile[] {
    return this.profiles.map(publicProvider);
  }

  get(id: string): ProviderProfile | undefined {
    return this.profiles.find((profile) => profile.id === id);
  }

  put(profile: ProviderProfile): Promise<ProviderProfile> {
    return this.update(async () => {
      const previous = this.get(profile.id);
      const key = profile.apiKey;
      const apiKey = !key || key === maskKey(previous?.apiKey) ? previous?.apiKey ?? '' : key;
      const next = { ...profile, apiKey };
      const profiles = previous ? this.profiles.map((p) => p.id === next.id ? next : p) : [...this.profiles, next];
      await writeJson(this.path, profiles);
      this.profiles = profiles;
      return publicProvider(next);
    });
  }

  delete(id: string): Promise<boolean> {
    return this.update(async () => {
      if (!this.get(id)) return false;
      const profiles = this.profiles.filter((profile) => profile.id !== id);
      await writeJson(this.path, profiles);
      this.profiles = profiles;
      return true;
    });
  }

  private update<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.updates.then(fn);
    this.updates = task.then(() => undefined, () => undefined);
    return task;
  }
}
