'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Pause, Play } from '@phosphor-icons/react';
import type { CinematicArt } from './cinematic-scenes';
import { isStudyVisual, STUDY_MOTION, type StudyVisual } from './study-motion';
import s from './sections.module.css';

function TacticsBoard() {
  const id = useId();
  const boardDots = `${id}-board-dots`;
  const inkDots = `${id}-ink-dots`;
  const inkMask = `${id}-ink-mask`;
  const board = 'M2 3 249 0 251 149 0 154Z';
  return (
    <g transform="translate(956 322) rotate(-3 126 77)">
      <defs>
        {/* Same dot pitch and angle as the court SVG, scaled to this layer's viewBox. */}
        <pattern id={boardDots} width="7.25" height="7.25" patternUnits="userSpaceOnUse" patternTransform="rotate(25)">
          <circle cx="3.625" cy="3.625" r="1.54" fill="#0a0b0d" opacity=".43" />
        </pattern>
        <pattern id={inkDots} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(25)">
          <rect width="4" height="4" fill="white" />
          <circle cx="2" cy="2" r=".72" fill="#606060" />
          <circle cx=".5" cy=".5" r=".34" fill="#a0a0a0" />
        </pattern>
        <mask id={inkMask} x="0" y="0" width="252" height="154" maskUnits="userSpaceOnUse">
          <rect width="252" height="154" fill={`url(#${inkDots})`} />
        </mask>
      </defs>
      <path d={board} transform="translate(4 5)" fill="#151515" opacity=".42" />
      <path d={board} fill="#b3b3af" stroke="#282828" strokeWidth="2" />
      <path d={board} fill={`url(#${boardDots})`} />
      <g fill="none" stroke="#313131" strokeWidth="1.5" opacity=".63">
        <rect x="16" y="17" width="220" height="120" />
        <path d="M16 56h54v42H16m54-42a21 21 0 0 1 0 42M16 28h15a49 49 0 0 1 0 98H16m220-73a24 24 0 0 0 0 48M26 70v14" />
        <circle cx="31" cy="77" r="3.5" />
      </g>
      <g className={s.sceneTacticsInk} mask={`url(#${inkMask})`} fill="none" stroke="#984b2a" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round">
        <path className={s.sceneTacticsXs} pathLength="1" stroke="#1d1e1e" d="M141 45q6 8 13 14m-1-14q-4 8-12 15m-45 33q5 7 12 13m-1-13-12 13" />
        <path className={s.sceneTacticsCircle} pathLength="1" d="M166 53c1 11-7 19-19 19-11 1-20-7-19-19 0-10 9-18 20-18 11 0 18 8 18 18" />
        <path className={s.sceneTacticsRoute} pathLength="1" d="M154 76c15 18 0 34-18 39-18 6-39 5-53-4s-21-22-17-36m-8 8 8-8 5 10" />
      </g>
    </g>
  );
}

function PrinterMotion() {
  const rail = useId();
  const housing = useId();
  return (
    <>
      <defs>
        <linearGradient id={rail} x2="0" y2="1">
          <stop stopColor="#9696ae" />
          <stop offset=".24" stopColor="#444154" />
          <stop offset=".43" stopColor="#a8a2b1" />
          <stop offset=".69" stopColor="#595568" />
          <stop offset="1" stopColor="#272433" />
        </linearGradient>
        <linearGradient id={housing} x2="1" y2="1">
          <stop stopColor="#585467" />
          <stop offset=".42" stopColor="#343143" />
          <stop offset="1" stopColor="#211b2a" />
        </linearGradient>
      </defs>
      <ellipse className={s.scenePrintedRim} cx="999" cy="488" rx="43" ry="3.4" pathLength="1" fill="none" stroke="#ffd084" strokeWidth="2" />
      <g className={s.sceneGantry}>
        <rect x="702" y="400" width="579" height="31" rx="3" fill={`url(#${rail})`} stroke="#272533" strokeWidth="2" />
        <path d="M708 409h566m-566 13h566" fill="none" stroke="#272533" strokeWidth="2.2" />
        <g fill={`url(#${housing})`} stroke="#201c2a" strokeWidth="2">
          <rect x="689" y="389" width="39" height="52" rx="5" />
          <rect x="1253" y="389" width="38" height="52" rx="5" />
        </g>
        <path d="M695 395h26m539 0h25M695 435h26m539 0h25" fill="none" stroke="#797387" strokeWidth="1.5" />
        <g className={s.scenePrintHead}>
          <path d="M992 389v-14q0-14 14-14h78" fill="none" stroke="#242132" strokeLinecap="round" strokeWidth="8" />
          <path d="M992 389v-14q0-14 14-14h78" fill="none" stroke="#d77b42" strokeLinecap="round" strokeWidth="2" />
          <rect x="979" y="381" width="40" height="17" rx="3" fill="#383044" stroke="#726579" strokeWidth="1.5" />
          <path d="M966 405l8-11h55l9 9v58l-9 8h-54l-9-8z" fill={`url(#${housing})`} stroke="#221e2d" strokeLinejoin="round" strokeWidth="3" />
          <path d="M973 406l5-6h48l5 5v53" fill="none" stroke="#898093" strokeWidth="1.5" />
          <circle cx="1000" cy="432" r="21" fill="#171621" stroke="#6d6375" strokeWidth="1.5" />
          <g className={s.scenePrinterFan} fill="#554d64">
            <path d="M1000 431q-15-12-7-16 8-3 10 13m-2 5q12-15 16-7 3 8-13 10m-5-3q15 12 7 16-8 3-10-13m1-5q-12 15-16 7-3-8 13-10" />
          </g>
          <circle cx="1000" cy="432" r="6" fill="#24212f" stroke="#655b71" strokeWidth="1.2" />
          <path d="M975 410h1m48 0h1m-50 44h1m48 0h1" stroke="#bcb1be" strokeLinecap="round" strokeWidth="3" />
          <path d="M990 469h20v9l-7 6-3 4-3-4-7-6z" fill="#ce844b" stroke="#5a352b" strokeWidth="1.5" />
          <path d="M993 474h14" stroke="#f6bd80" strokeWidth="1.5" />
        </g>
      </g>
    </>
  );
}

function StudyMarks({ art }: { art: StudyVisual }) {
  return STUDY_MOTION[art].map((effect, index) => {
    if (effect.kind === 'light') {
      const [cx, cy, rx, ry] = effect.ellipse;
      return <ellipse key={index} className={s.sceneStudyLight} cx={cx} cy={cy} rx={rx} ry={ry} fill={effect.color} />;
    }
    if (effect.kind === 'patch') return <path key={index} className={s.sceneStudyPatch} d={effect.path} fill={effect.color} />;
    return <path key={index} className={effect.kind === 'trace' ? s.sceneStudyTrace : s.sceneStudyDrift} d={effect.path}
      pathLength="1" fill="none" stroke={effect.color} strokeWidth={effect.width} strokeLinecap="round" />;
  });
}

const FULL_VIEW = '0 0 1600 900';

export default function SceneAtmosphere({ art, focus, still = false }: { art: CinematicArt | StudyVisual; focus?: string; still?: boolean }) {
  const [paused, setPaused] = useState(false);
  const [view, setView] = useState(FULL_VIEW);
  const svg = useRef<SVGSVGElement>(null);
  // Hero images use object-fit: cover. Crop the SVG marks to the same area and focus point.
  useEffect(() => {
    if (!focus || !svg.current) return;
    const [x, y] = focus.split(' ').map((part) => parseFloat(part) / 100);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const scale = Math.max(width / 1600, height / 900);
      const wide = width / scale;
      const tall = height / scale;
      setView(`${(1600 - wide) * x} ${(900 - tall) * y} ${wide} ${tall}`);
    });
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, [focus]);
  const tactics = art === 'hoops';
  return (
    <>
      <svg ref={svg} className={`${s.sceneAtmosphere}${art === 'workbench' ? ` ${s.sceneMachine}` : ''}`}
        viewBox={focus ? view : FULL_VIEW} preserveAspectRatio="none" aria-hidden="true"
        data-study={isStudyVisual(art) ? art : undefined}
        data-tactics={tactics || undefined} data-still={still || undefined} data-paused={paused}>
        {isStudyVisual(art) && <StudyMarks art={art} />}
        {art === 'ceramics' && (
          <>
            <path className={s.sceneLight} d="M1370 95 1590 180 1085 755 855 715Z" fill="#ffc885" />
            <ellipse className={s.sceneFlame} cx="1491" cy="503" rx="35" ry="29" fill="#ff8731" />
            <g className={s.sceneDust} fill="#ffdfad">
              <circle cx="932" cy="578" r="1.8" />
              <circle cx="988" cy="617" r="2.1" />
              <circle cx="1030" cy="542" r="1.3" />
              <circle cx="1079" cy="480" r="1.6" />
              <circle cx="1127" cy="575" r="1.2" />
              <circle cx="1156" cy="455" r="2" />
              <circle cx="1208" cy="391" r="1.5" />
              <circle cx="1269" cy="428" r="1.1" />
              <circle cx="1298" cy="345" r="1.4" />
            </g>
          </>
        )}
        {art === 'bakery' && (
          <>
            <ellipse className={s.sceneFlame} cx="1090" cy="439" rx="53" ry="39" fill="#ff7a1c" />
            <g className={s.sceneSteam} fill="none" stroke="#ffddae" strokeWidth="5" strokeLinecap="round">
              <path d="M811 542c-18-32 15-46 4-74-6-15-7-28 4-40" />
              <path d="M997 521c-19-24 25-42 12-70-11-23-3-36 12-45" />
              <path d="M1200 554c-15-38 21-42 8-68-8-17-6-32 5-47" />
            </g>
          </>
        )}
        {art === 'alterations' && (
          <g className={s.sceneRain} fill="none" stroke="#afe5ff" strokeWidth="2" strokeLinecap="round">
            <path d="M830 94l1 24m95-60 1 34m63-13 1 16m73-49 1 29m73 33 1 26m65-69 1 43m66 21 1 20m60-80 1 34m44 34 1 18" />
            <path d="M847 240l1 16m50-47 1 32m43 21 1 21m79-59 1 26m69-47 1 18m73-2 1 32m105-39 1 21m66 33 1 31" />
          </g>
        )}
        {art === 'candles' && (
          <g className={s.sceneFlame} fill="#ffb557">
            <ellipse cx="1046" cy="393" rx="51" ry="72" />
            <ellipse cx="1050" cy="735" rx="76" ry="27" />
          </g>
        )}
        {art === 'workbench' && (
          <>
            <path className={s.sceneLamp} d="M1330 141 1461 164 1582 575 1114 571Z" fill="#ffc077" />
            <PrinterMotion />
            <g className={s.sceneDust} fill="#ffdfad">
              <circle cx="962" cy="482" r="1.5" />
              <circle cx="990" cy="549" r="1.4" />
              <circle cx="1037" cy="355" r="1.3" />
              <circle cx="1081" cy="407" r="1.7" />
              <circle cx="1112" cy="332" r="1.2" />
              <circle cx="1165" cy="288" r="1.7" />
              <circle cx="1195" cy="382" r="1.3" />
            </g>
          </>
        )}
        {art === 'hoopsLegacy' && (
          <>
            <g className={s.sceneCourtGlow} fill="#ff762d">
              <ellipse cx="1225" cy="462" rx="130" ry="87" />
              <ellipse cx="1380" cy="215" rx="80" ry="44" />
            </g>
            <path className={s.sceneCourtSweep} d="M1110 507h54L1030 900h-54Z" fill="#ff7829" />
          </>
        )}
        {art === 'tutor' && (
          <g className={s.sceneDeskSteam} fill="none" stroke="#ffe1ba" strokeWidth="2.5" strokeLinecap="round">
            <path d="M706 469c-16-15 13-25 3-41-8-12-5-23 4-30" />
            <path d="M722 468c-7-12 15-22 11-36-3-11-5-16 3-24" />
          </g>
        )}
        {tactics && <TacticsBoard />}
        {art === 'calculator' && (
          <g className={s.sceneScreenCursor} fill="#fff" shapeRendering="crispEdges">
            <path d="M926 155h5v445h-5z" />
            <path d="M906 310h45v5h-45zm0 40h45v5h-45zm0-35h5v35h-5zm40 0h5v35h-5z" />
          </g>
        )}
      </svg>
      {!still && <button
        type="button"
        className={s.sceneMotionButton}
        aria-label={paused ? 'Play background motion' : 'Pause background motion'}
        title={paused ? 'Play background motion' : 'Pause background motion'}
        onClick={() => setPaused((value) => !value)}
      >
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </button>}
    </>
  );
}
