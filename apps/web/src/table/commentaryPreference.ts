import { create } from 'zustand';

const key = 'ww.commentary.visible.v1';
function readPreference() {
  try { return localStorage.getItem(key) !== '0'; }
  catch { return true; }
}

export const useCommentaryPreference = create<{ enabled: boolean }>(() => ({ enabled: readPreference() }));

export function setCommentaryPreference(enabled: boolean) {
  useCommentaryPreference.setState({ enabled });
  try { localStorage.setItem(key, enabled ? '1' : '0'); }
  catch { /* 当前会话仍保留显示偏好。 */ }
}
