'use client';

// The collab post form's photo field: the browser makes a large photo smaller (lib/image-compress.ts: at most 1600px,
// WebP) before the form sends it, so uploads stay small. Without script the plain file field still works, and the
// server checks the size and type either way (lib/collab-photo.ts).
import { useState } from 'react';
import { compressImage } from '@/lib/image-compress';

export default function CollabPhotoInput({ id, name = 'photo' }: { id: string; name?: string }) {
  const [note, setNote] = useState('');
  return (
    <>
      <input
        id={id}
        name={name}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          setNote('');
          if (!file) return;
          try {
            const small = await compressImage(file);
            if (small !== file && typeof DataTransfer !== 'undefined') {
              const dt = new DataTransfer();
              dt.items.add(small);
              input.files = dt.files;
            }
            if ((input.files?.[0]?.size ?? 0) > 5 * 1024 * 1024) setNote('That photo is over 5 MB. Pick a smaller one.');
          } catch {
            // Kept as picked; the server checks it.
          }
        }}
      />
      {note && (
        <span role="alert" style={{ color: 'var(--form-error-text)', fontSize: '0.88rem' }}>
          {note}
        </span>
      )}
    </>
  );
}
