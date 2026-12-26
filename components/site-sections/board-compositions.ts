import { focusPosition, type Content, type LinkValue, type ListItem } from '@/lib/builder/types';

export const BOARD_MATERIALS = [
  { value: 'whiteboard', label: 'Whiteboard' },
  { value: 'chalkboard', label: 'Chalkboard' },
  { value: 'corkboard', label: 'Corkboard' },
] as const;

export type BoardMaterial = typeof BOARD_MATERIALS[number]['value'];

export const BOARD_STUDY_PRINTS = new Map([
  ['/templates/photos/paint-palette.webp', '/templates/boards/palette-study.svg'],
  ['/templates/photos/plants-window.webp', '/templates/boards/window-light.svg'],
  ['/templates/photos/wood-shavings.webp', '/templates/boards/material-study.svg'],
]);

export type Placement = { x: number; y: number };

export const MAX_BOARD_NOTES = 12;
export const NOTE_SLOTS: Placement[] = [
  { x: 32, y: 84 }, { x: 68, y: 84 }, { x: 26, y: 14 }, { x: 74, y: 14 },
  { x: 18, y: 82 }, { x: 82, y: 84 }, { x: 31, y: 18 }, { x: 69, y: 18 },
];

export type BoardNote = Placement & { id: string; text: string; index?: number };

type Piece = {
  id: string;
  label: string;
  position: Placement;
  tilt: number;
  index?: number;
} & (
  | { kind: 'photo'; image: string; focus?: string }
  | { kind: 'sketch' }
  | { kind: 'checklist'; title: string; lines: string[] }
);

export type BoardComposition = {
  material: BoardMaterial;
  title: string;
  accent: string;
  intro: string;
  action: LinkValue;
  drawing: string;
  visitor: { draw: boolean; editNotes: boolean; move: boolean };
  notes: BoardNote[];
  pieces: Piece[];
};

type BoardStarter = { title: string; accent: string; intro: string; pieces: ListItem[] };

const BOARD_STARTERS: Record<BoardMaterial, BoardStarter> = {
  chalkboard: {
    title: 'Painting classes',
    accent: 'for beginners',
    intro: 'Two hours, all materials included, and a painting to take home.',
    pieces: [
      { kind: 'sketch', title: 'Chalk brush study', image: '', text: '', position: '84 24' },
      { kind: 'photo', title: 'Painting palette photo', image: '/templates/photos/paint-palette.webp', text: '', position: '16 75' },
      { kind: 'note', title: '', image: '', text: 'Mix a color you’ve never used before.', position: '16 24' },
      { kind: 'note', title: '', image: '', text: 'Try the same shape with three different brushes.', position: '81 76' },
    ],
  },
  whiteboard: {
    title: 'Put your idea',
    accent: 'on the page.',
    intro: 'Start with a sketch, add what you know, and see how a custom project takes shape.',
    pieces: [
      { kind: 'checklist', title: 'The brief', image: '', text: 'What it’s for\nWhere it goes\nWhen you need it', position: '85 24' },
      { kind: 'sketch', title: 'Marker sketch', image: '', text: '', position: '16 76' },
      { kind: 'note', title: '', image: '', text: 'What does this piece need to do?', position: '18 23' },
      { kind: 'note', title: '', image: '', text: 'Try it once at full size before committing.', position: '83 74' },
    ],
  },
  corkboard: {
    title: 'A portfolio',
    accent: 'in the making.',
    intro: 'Collect references, arrange the work, and keep the notes that connect them.',
    pieces: [
      { kind: 'photo', title: 'Window light photograph', image: '/templates/photos/plants-window.webp', text: '', position: '16 24' },
      { kind: 'photo', title: 'Materials photograph', image: '/templates/photos/wood-shavings.webp', text: '', position: '84 76' },
      { kind: 'note', title: '', image: '', text: 'Keep the window light soft.', position: '84 23' },
      { kind: 'note', title: '', image: '', text: 'A closer crop for the next study?', position: '16 74' },
    ],
  },
};

export const formatPlacement = ({ x, y }: Placement) => `${Math.round(x)} ${Math.round(y)}`;

function parsePlacement(value: ListItem[string]): Placement | undefined {
  const match = typeof value === 'string' ? /^(\d{1,3})\s+(\d{1,3})$/.exec(value.trim()) : null;
  if (!match) return undefined;
  const x = Number(match[1]);
  const y = Number(match[2]);
  return x <= 100 && y <= 100 ? { x, y } : undefined;
}

export function boardDefaults(material: BoardMaterial): Content {
  const { title, accent, intro, pieces } = BOARD_STARTERS[material];
  return {
    material,
    image: '',
    title,
    accent,
    intro,
    action: { label: '', href: '' },
    drawing: '',
    visitorDrawing: 'on',
    visitorNotes: 'on',
    visitorMovement: 'on',
    pieces: pieces.map((piece) => ({ ...piece })),
  };
}

export function classroomBoardDefaults(): Content {
  return {
    ...boardDefaults('chalkboard'),
    title: 'Same fraction',
    accent: 'different pieces.',
    intro: 'One out of two and two out of four cover the same amount.',
    pieces: [
      { kind: 'photo', title: 'Worked example: one half equals two fourths', image: '/templates/boards/fraction-bars.svg', text: '', position: '19 23' },
      { kind: 'note', title: '', image: '', text: 'Why does cutting each half again leave the shaded amount the same?', position: '82 23' },
      { kind: 'note', title: '', image: '', text: 'How would you show the same amount with six equal pieces?', position: '18 76' },
      { kind: 'checklist', title: 'Compare', image: '', text: 'Count shaded parts\nCheck the lengths', position: '82 76' },
    ],
  };
}

const words = (value: unknown) => typeof value === 'string' ? value : '';

export function sectionBoard(content: Content): BoardComposition {
  const material = BOARD_MATERIALS.find((option) => option.value === content.material)?.value ?? 'whiteboard';
  const notes: BoardNote[] = [];
  const pieces: Piece[] = [];
  const items = Array.isArray(content.pieces) ? content.pieces : [];
  items.forEach((item, index) => {
    const position = parsePlacement(item.position) ?? NOTE_SLOTS[index % NOTE_SLOTS.length];
    const id = `piece-${index}`;
    const title = words(item.title);
    const text = words(item.text);
    const part = { id, index, position, tilt: index % 2 ? 8 : -9 };
    switch (item.kind) {
      case 'photo':
        pieces.push({ ...part, kind: 'photo', label: title || 'photo', image: words(item.image), focus: focusPosition(item.imageFocus) });
        break;
      case 'sketch':
        pieces.push({ ...part, kind: 'sketch', label: title || 'sketch' });
        break;
      case 'checklist':
        pieces.push({ ...part, kind: 'checklist', label: title || 'checklist', title, lines: text.split('\n').map((line) => line.trim()).filter(Boolean) });
        break;
      default:
        notes.push({ id, index, text, ...position });
    }
  });
  const action = content.action as LinkValue | undefined;
  return {
    material, title: words(content.title), accent: words(content.accent), intro: words(content.intro),
    action: { label: words(action?.label), href: words(action?.href) },
    drawing: words(content.drawing),
    visitor: {
      draw: content.visitorDrawing !== 'off',
      editNotes: content.visitorNotes !== 'off',
      move: content.visitorMovement !== 'off',
    },
    notes, pieces,
  };
}
