'use client';

// A whole number with a minus and a plus beside it, so nobody has to type one (a product's stock, a class's places).
import type { InputHTMLAttributes } from 'react';
import { Minus, Plus } from '@phosphor-icons/react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PieceForm.module.css';

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

export default function Stepper({ value, onChange, min = 0, max, ...box }: {
  value: string;
  onChange: (next: string) => void;
  min?: number;
  max: number;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max'>) {
  const n = num(value);
  return (
    <div className={styles.stepper}>
      <button type="button" aria-label="One less" aria-disabled={!(n > min)} onClick={() => n > min && onChange(String(n - 1))}><Minus size={20} weight="bold" aria-hidden="true" /></button>
      <input {...box} className={ui.input} inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" aria-label="One more" aria-disabled={n >= max} onClick={() => !(n >= max) && onChange(String(Math.max(min, (n || 0) + 1)))}><Plus size={20} weight="bold" aria-hidden="true" /></button>
    </div>
  );
}
