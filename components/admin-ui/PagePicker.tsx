'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CaretRight, FileText } from '@phosphor-icons/react';
import Choices from './Choices';
import styles from './Choices.module.css';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export default function PagePicker({ pages }: { pages: { key: string; title: string; path: string | null; meta: string; address?: string; draft: boolean }[] }) {
  const [query, setQuery] = useState('');
  const results = pages.filter(p => (p.title + ' ' + (p.path ?? '')).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <label className={ui.field}>Find a page
        <input type="search" className={ui.input} value={query} onChange={e => setQuery(e.target.value)} placeholder="Type a page name" />
      </label>
      {results.length ? (
        <Choices key={query} noun="pages">
          {results.map(p => (
            <Link key={p.key} href={`/admin/pages/${p.key}`} className={styles.card}>
              <FileText aria-hidden /><span><strong>{p.title}</strong><small title={p.address}>{p.meta}</small></span><CaretRight aria-hidden />
            </Link>
          ))}
        </Choices>
      ) : <p>No pages found. Try a shorter name.</p>}
    </>
  );
}
