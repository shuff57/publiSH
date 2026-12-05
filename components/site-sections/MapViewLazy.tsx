'use client';

import dynamic from 'next/dynamic';
import s from './sections.module.css';

/**
 * The Map section's map, drawn only in the browser: the map library is large and the server never
 * needs it. Until it loads, an empty frame of the same shape holds the place, so nothing jumps.
 */
const MapView = dynamic(() => import('./MapView'), {
  ssr: false,
  loading: () => <div className={s.mapFrame} style={{ aspectRatio: '16 / 9' }} aria-hidden="true" />,
});

export default MapView;
