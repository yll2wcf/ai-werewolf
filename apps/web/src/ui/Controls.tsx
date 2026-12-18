import clsx from 'clsx';
import { ChevronDown, X } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './controls.css';

export function Button({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={clsx('button', className)} {...props} />;
}

export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className="select-wrap"><select {...props}>{children}</select><ChevronDown size={14} aria-hidden /></span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function Toggle({ checked, onChange, children, disabled }: {
  checked: boolean; onChange: (value: boolean) => void; children: ReactNode; disabled?: boolean;
}) {
  return <label className="toggle"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} /><span className="switch" /><span>{children}</span></label>;
}

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return createPortal(<dialog className="panel dialog" ref={ref} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => {
    if (event.target === event.currentTarget) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }
  }}>
    <header><h2>{title}</h2><Button className="icon-button" aria-label="关闭" onClick={onClose}><X /></Button></header>
    {children}
  </dialog>, document.fullscreenElement ?? document.body);
}

export function Brand({ small = false }: { small?: boolean }) {
  return <a href="#/" className={clsx('brand', small && 'brand-small')} aria-label="月夜议会，返回大厅">
    <img src="/assets/ui/emblem.png" alt="" />
    <span><strong>月夜议会</strong>{!small && <small>AI 狼人杀</small>}</span>
  </a>;
}
