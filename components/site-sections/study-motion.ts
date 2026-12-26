type Effect =
  | { kind: 'light'; color: string; ellipse: [cx: number, cy: number, rx: number, ry: number] }
  | { kind: 'trace' | 'drift' | 'patch'; color: string; path: string; width?: number };

// Each effect sits on a detail of its own artwork in the shared 1600 by 900 viewBox.
export const STUDY_MOTION = {
  pantry: [
    { kind: 'trace', color: '#ffd989', path: 'M1178 474q-13 50 1 112m19-103q-7 35 2 76', width: 3 },
  ],
  greenhouse: [
    { kind: 'light', color: '#e3f0ae', ellipse: [1290, 299, 154, 74] },
    { kind: 'drift', color: '#c4daac', path: 'M1089 397q39-18 67-10m125 109q29-20 60-20', width: 3 },
  ],
  spoke: [
    { kind: 'trace', color: '#ff825e', path: 'M1145 725q78-484 446-697', width: 4 },
    { kind: 'trace', color: '#ffab75', path: 'M893 463l186-226', width: 3 },
  ],
  grain: [
    { kind: 'drift', color: '#edb279', path: 'M863 700q-12-22 8-32 14-7 14 5m26-40h1m44 45h1m60-32h1m63 44h1', width: 3 },
  ],
  roastery: [
    { kind: 'drift', color: '#d3beb2', path: 'M1055 596c-17-49 38-54 28-96m119 64c-20-31 24-52 13-86m91 62c-16-34 22-50 13-76', width: 5 },
  ],
  streetfood: [
    { kind: 'patch', color: '#ffce60', path: 'M1050 347h8v8h-8zm43 7h8v8h-8zm48 9h8v8h-8zm47 11h8v8h-8zm51 12h8v8h-8z' },
    { kind: 'patch', color: '#e490db', path: 'M1445 116h16v10h-16zm19-13h20v12h-20zm21-15h14v12h-14z' },
  ],
  winebar: [
    { kind: 'patch', color: '#ffe7a1', path: 'M1008 251l66-53 47 41-63 48zm371-94 48-27 22 50-43 39zm-157 421 35-44 44 20-24 59z' },
  ],
  beerhall: [
    { kind: 'patch', color: '#ffe4a4', path: 'M806 210l24-5 3 19-20 4zm102-65 24-5 4 21-24 2zm166 301 18 3-4 20-19-5zm-136 216 23-8 8 16-22 8zm395-57 23-6 6 15-18 9z' },
  ],
  florist: [
    { kind: 'trace', color: '#ffd5b1', path: 'M1130 549l7-5m5-3 8-4m6-2 8-2m6-1h8m6 1 9 3m5 3 7 4m5 4 6 6', width: 3 },
  ],
  barber: [
    { kind: 'drift', color: '#f0efdf', path: 'M838 382h1m34-68h1m33 139h1m36 51h1m33-129h1m65-93h1m-6 201h1m77-47h1m68-106h1', width: 3 },
  ],
  photographer: [
    { kind: 'light', color: '#fff0c9', ellipse: [1280, 403, 135, 54] },
    { kind: 'trace', color: '#fff0d5', path: 'M1136 221l176 37m28 6 41 9', width: 3 },
  ],
  nightmarket: [
    { kind: 'light', color: '#ffaf51', ellipse: [900, 304, 31, 37] },
    { kind: 'light', color: '#ffba59', ellipse: [1270, 217, 46, 39] },
  ],
  launch: [
    { kind: 'trace', color: '#ffb865', path: 'M564 821c211-241 519-314 1032-475', width: 4 },
    { kind: 'patch', color: '#c9e776', path: 'M1136 457a5 5 0 1 0 .1 0zm50-16a5 5 0 1 0 .1 0zm54-17a5 5 0 1 0 .1 0z' },
  ],
  gignight: [
    { kind: 'light', color: '#d6a1ff', ellipse: [1000, 161, 78, 43] },
    { kind: 'trace', color: '#d9fc74', path: 'M871 436l16 3-11 10 14 4-11 12', width: 3 },
  ],
  boosters: [
    { kind: 'trace', color: '#f6d28a', path: 'M987 687l7-3m6-2 7-2m6-2 7-1m6 0 7 1m6 1 7 3', width: 3 },
    { kind: 'light', color: '#ffd389', ellipse: [1477, 137, 44, 39] },
  ],
  shop: [
    { kind: 'light', color: '#ffd698', ellipse: [1215, 474, 105, 61] },
    { kind: 'drift', color: '#ffd29b', path: 'M886 284h1m19-40h1m66 80h1m56-45h1', width: 3 },
  ],
  local: [
    { kind: 'light', color: '#ffc16c', ellipse: [1152, 432, 108, 83] },
    { kind: 'drift', color: '#ffdbb1', path: 'M1090 672q-16-25 5-43m34 36q-7-22 7-38', width: 4 },
  ],
  soon: [
    { kind: 'light', color: '#eac9a9', ellipse: [1103, 348, 193, 32] },
    { kind: 'drift', color: '#eee5d3', path: 'M915 534q185-47 441-118m-318 245q217-41 512-176', width: 8 },
  ],
  workshop: [
    { kind: 'drift', color: '#ebe6ce', path: 'M283 576h1m45 67h1m41-48h1m180 93h1m519 63h1m57-32h1m48-43h1m43 17h1', width: 3 },
  ],
  studio: [
    { kind: 'trace', color: '#5472c6', path: 'M1070 612q64-18 116-8m-92 18q48-13 79-10', width: 3 },
  ],
  portfolio: [
    { kind: 'light', color: '#fff0ca', ellipse: [375, 246, 98, 34] },
    { kind: 'light', color: '#fff0ca', ellipse: [1410, 697, 92, 44] },
  ],
} satisfies Record<string, Effect[]>;

export type StudyVisual = keyof typeof STUDY_MOTION;

export function isStudyVisual(key: string): key is StudyVisual {
  return Object.hasOwn(STUDY_MOTION, key);
}

export function studyVisualFor(image: string): StudyVisual | undefined {
  const key = /^\/templates\/studies\/([a-z]+)\.svg$/.exec(image)?.[1];
  return key && isStudyVisual(key) ? key : undefined;
}
