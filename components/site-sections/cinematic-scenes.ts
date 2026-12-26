import type { Section } from '@/lib/builder/types';

export const CINEMATIC_ART = {
  ceramics: {
    image: '/templates/scenes/ceramics-dusk.svg',
    alt: 'Glazed pottery on a workbench below an adobe arch, with a glowing kiln and desert cliffs beyond.',
    shadow: '33 21 25',
  },
  bakery: {
    image: '/templates/scenes/bakery-dawn.svg',
    alt: 'A papier-mâché bakery with golden loaves, a raspberry-red oven and a green door opening onto sunrise.',
    shadow: '47 28 43',
  },
  alterations: {
    image: '/templates/scenes/alterations-rain.svg',
    alt: 'An indigo ink drawing of a sewing machine, tailor’s shears and a patched jacket beside a rainy window.',
    shadow: '13 24 47',
  },
  candles: {
    image: '/templates/scenes/candles-twilight.svg',
    alt: 'A thickly painted canvas of a lit amber candle, a wax pitcher and ribbon-wrapped gifts at twilight.',
    shadow: '45 19 42',
  },
  workbench: {
    image: '/templates/scenes/printer-workbench-photo.webp',
    motion: '/templates/scenes/printer-workbench-motion.svg',
    alt: 'A printed miniature workshop with an orange vase on the printer, a laptop, hanging tools, swatches, a sample tray and a phone showing a speech bubble.',
    shadow: '34 23 23',
  },
  hoops: {
    image: '/templates/scenes/hoops-community-court-tactics.svg',
    alt: 'An empty park basketball court in gray halftone, with a hoop, a bench with a duffel and sneakers, and an orange basketball.',
    shadow: '17 19 22',
  },
  hoopsLegacy: {
    image: '/templates/scenes/hoops-court.webp',
    alt: 'A black-and-orange halftone comic of a street court at sunset, with a hoop, hanging sneakers, a plays clipboard, a ball and a duffel bag.',
    shadow: '19 14 12',
  },
  tutor: {
    image: '/templates/scenes/tutor-desk.svg',
    alt: 'A colored-pencil drawing of a tutor’s desk with a chalkboard, calendar, mug, open notebook, pencil cup and stack of books.',
    shadow: '19 28 51',
  },
  calculator: {
    image: '/templates/scenes/calculator-screen.svg',
    alt: 'A blue graphing calculator drawn in square pixels: a shaded bell curve on a dark screen beside rows of graph, arrow and number keys.',
    shadow: '23 23 23',
  },
} as const;

export type CinematicArt = keyof typeof CINEMATIC_ART;
export type SceneSpot = [label: string, href: string, area: string];

export function cinematicArtFor(image: string): CinematicArt | undefined {
  if (image === '/templates/scenes/printer-workbench.svg' || image === '/templates/scenes/printer-workbench.webp') return 'workbench';
  return (Object.keys(CINEMATIC_ART) as CinematicArt[]).find((art) => {
    const source = CINEMATIC_ART[art].image;
    return source === image || source.replace(/\.svg$/, '.webp') === image;
  });
}

export function cinematicScene(
  art: CinematicArt,
  id: string,
  title: string,
  text: string,
  spots: SceneSpot[],
): Section {
  return pictureScene(CINEMATIC_ART[art], id, title, text, spots);
}

export function pictureScene(
  { image, alt }: { image: string; alt: string },
  id: string,
  title: string,
  text: string,
  spots: SceneSpot[],
): Section {
  return {
    id,
    type: 'scene',
    content: {
      title, text, image, imageAlt: alt, heading: 'overlay', shape: '16:9', labels: 'hover',
      spots: spots.map(([label, href, area]) => ({ link: { label, href }, area })),
    },
    layout: { width: 'full', tone: 'plain', spacing: 'none' },
  };
}
