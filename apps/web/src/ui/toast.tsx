import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';

interface Notice { id: number; text: string; tone: 'error' | 'success' }
const useNotices = create<{ items: Notice[] }>(() => ({ items: [] }));
let id = 0;

function dismiss(key: number) {
  useNotices.setState(({ items }) => ({ items: items.filter((item) => item.id !== key) }));
}

export function toast(text: string, tone: Notice['tone'] = 'error') {
  const key = ++id;
  useNotices.setState(({ items }) => ({ items: [...items.slice(-2), { id: key, text, tone }] }));
  window.setTimeout(() => dismiss(key), 5500);
}

function observeFullscreen(listener: () => void) {
  document.addEventListener('fullscreenchange', listener);
  return () => document.removeEventListener('fullscreenchange', listener);
}

export function Toasts() {
  const items = useNotices((state) => state.items);
  const target = useSyncExternalStore(observeFullscreen, () => document.fullscreenElement ?? document.body);
  return createPortal(<div className="toasts" aria-live="polite"><AnimatePresence>
    {items.map((item) => <motion.div className="panel toast" key={item.id} data-tone={item.tone}
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 20 }}>
      {item.tone === 'error' ? <CircleAlert /> : <CircleCheck />}<span>{item.text}</span>
      <button aria-label="关闭提示" onClick={() => dismiss(item.id)}><X size={17} /></button>
    </motion.div>)}
  </AnimatePresence></div>, target);
}
