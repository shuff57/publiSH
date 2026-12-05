'use client';

import { useEffect, useRef, useState } from 'react';
import { MapPin } from '@phosphor-icons/react';
import { useEdit } from '@/components/builder/EditContext';
import { MAP_STYLE, formatPin, osmLink, type Pin } from '@/lib/map';
import s from './sections.module.css';

type MapLib = typeof import('maplibre-gl');

/** The site's look is dark or light (Site style): the map follows it. */
function isLight(): boolean {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content ?? '';
  return meta.trim().startsWith('light');
}

/**
 * The Map section's map. Visitors see a plain card until they press "Show map": nothing is loaded from
 * the map service before that. In the editor's preview the map is shown straight away and its pin
 * can be dragged; the new place (and the zoom) go back to the editor like typed text does.
 */
export default function MapView({ sid, pin, title, ratio, editing }: { sid: string; pin: Pin; title: string; ratio: string; editing: boolean }) {
  const edit = useEdit();
  const live = editing && !!edit;
  const [shown, setShown] = useState(live);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<import('maplibre-gl').Map | null>(null);
  const marker = useRef<import('maplibre-gl').Marker | null>(null);
  const lib = useRef<MapLib | null>(null);
  const pinRef = useRef(pin);
  // Asked for by pressing Show map (not shown straight away in the editor): focus goes to the map.
  const asked = useRef(false);
  // The newest pin for handlers; set after render.
  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);

  // Build the map once it is to be shown.
  useEffect(() => {
    if (!shown || !box.current) return;
    let cancelled = false;
    (async () => {
      try {
        const [m] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]);
        if (cancelled || !box.current) return;
        lib.current = m;
        const p = pinRef.current;
        const accent = getComputedStyle(box.current).getPropertyValue('--season').trim() || getComputedStyle(box.current).getPropertyValue('--accent').trim() || '#a9744a';
        const mp = new m.Map({
          container: box.current,
          style: isLight() ? MAP_STYLE.light : MAP_STYLE.dark,
          center: [p.lng, p.lat],
          zoom: p.zoom,
          attributionControl: { compact: true },
          // On the real page, scrolling past the map scrolls the page (two fingers, or Ctrl and the wheel, move the map).
          cooperativeGestures: !live,
        });
        mp.addControl(new m.NavigationControl({ showCompass: false }), 'top-right');
        const mk = new m.Marker({ color: accent, draggable: live }).setLngLat([p.lng, p.lat]).addTo(mp);
        mk.getElement().setAttribute('aria-label', `${titleRef.current}: the place on the map`);
        // Keyboard users land on the map that replaced the button (its arrow keys move it).
        if (asked.current) mp.getCanvas().focus();
        if (live && edit) {
          const send = () => {
            const ll = mk.getLngLat();
            edit.onEdit(sid, 'pin', formatPin({ lat: ll.lat, lng: ll.lng, zoom: mp.getZoom() }));
          };
          mk.on('dragend', send);
          mp.on('zoomend', (e) => {
            // Only the owner's own zooming, not the map following a new pin from the panel.
            if ((e as { originalEvent?: unknown }).originalEvent) send();
          });
        }
        mp.on('error', (e) => {
          // A missing tile is not worth a message; a style that cannot load is.
          if (!mp.isStyleLoaded() && (e as { error?: { status?: number } }).error) setFailed(true);
        });
        map.current = mp;
        marker.current = mk;
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
  }, [shown, live, edit, sid]);

  // The pin's name follows the heading without rebuilding the map.
  const titleRef = useRef(title);
  useEffect(() => {
    titleRef.current = title;
    marker.current?.getElement().setAttribute('aria-label', `${title}: the place on the map`);
  }, [title]);

  // A new place from the panel (or Undo): move the pin and the map there.
  useEffect(() => {
    const mp = map.current;
    const mk = marker.current;
    if (!mp || !mk) return;
    const cur = mk.getLngLat();
    if (Math.abs(cur.lat - pin.lat) < 1e-6 && Math.abs(cur.lng - pin.lng) < 1e-6 && Math.abs(mp.getZoom() - pin.zoom) < 0.05) return;
    mk.setLngLat([pin.lng, pin.lat]);
    mp.jumpTo({ center: [pin.lng, pin.lat], zoom: pin.zoom });
  }, [pin]);

  return (
    <>
      <div className={s.mapFrame} style={{ aspectRatio: ratio }} data-no-drag={live ? '' : undefined}>
        {shown ? (
          <div ref={box} className={s.mapCanvas} role="region" aria-label={`Map: ${title}`} />
        ) : (
          <button
            type="button"
            className={s.mapStart}
            onClick={() => {
              asked.current = true;
              setShown(true);
            }}
          >
            <span className={s.mapPin} aria-hidden="true">
              <MapPin size={26} weight="fill" />
            </span>
            <span className={s.mapStartLabel}>Show map</span>
            <span className={s.mapFrom}>Loads a map from OpenFreeMap</span>
          </button>
        )}
        {failed && <p className={s.mapError}>The map could not be loaded just now.</p>}
      </div>
      <p className={s.mapLinks}>
        <a href={osmLink(pin)} target="_blank" rel="noreferrer">
          Open the map in OpenStreetMap
        </a>
      </p>
    </>
  );
}
