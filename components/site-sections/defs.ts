// 4U3D's section types for the page builder: what each one is called, the fields the owner fills in,
// which layout presets it offers, and what a new one starts with. The look of each lives in render.tsx.
// Pure data, so the server can validate pages without loading any components.
import type { FieldDef, LinkValue, SectionDefs } from '@/lib/builder/types';
import { parseVideo } from '@/lib/video';
import { NEW_AREA } from '@/lib/builder/area';

const link = (label = '', href = ''): LinkValue => ({ label, href });

const TITLE: FieldDef = { kind: 'text', key: 'title', label: 'Heading', max: 90, inline: true };
const BODY: FieldDef = { kind: 'rich', key: 'body', label: 'Text', max: 4000, inline: true, help: 'Leave a blank line between paragraphs. **bold**, *italic*, [link words](/page).' };

export const SECTION_DEFS: SectionDefs = {
  hero: {
    type: 'hero',
    label: 'Hero',
    description: 'A big opening: heading, a line of text, buttons and a large photo.',
    group: 'content',
    titleField: 'title',
    fields: [
      { kind: 'text', key: 'eyebrow', label: 'Small line above', max: 60, inline: true },
      { ...TITLE, required: true },
      { kind: 'textarea', key: 'text', label: 'Text', max: 300, inline: true },
      { kind: 'link', key: 'primary', label: 'Button' },
      { kind: 'link', key: 'secondary', label: 'Second button' },
      { kind: 'image', key: 'image', label: 'Photo' },
      { kind: 'text', key: 'imageAlt', label: 'Photo description', max: 160, help: 'For people who cannot see the photo. Leave empty if it is only decoration.' },
      { kind: 'text', key: 'video', label: 'Moving photo', max: 300, help: 'Optional: a short looping video on this site (an .mp4 address starting with /). It plays silently over the photo; the photo shows while it loads and for anyone whose device asks for less motion.' },
    ],
    layout: { photo: 'beside', imageSide: 'right', height: 'L', align: 'left', tone: 'plain', spacing: 'M' },
    defaults: () => ({ eyebrow: '', title: 'A new heading', text: 'One or two lines about it.', primary: link('See the menu', '/#menu'), secondary: link(), image: '', imageAlt: '' }),
  },

  text: {
    type: 'text',
    label: 'Text',
    description: 'A heading and paragraphs.',
    group: 'content',
    titleField: 'title',
    fields: [TITLE, { ...BODY, required: true }, { kind: 'link', key: 'link', label: 'Link below' }],
    layout: { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: 'A heading', body: 'Write a paragraph here.', link: link() }),
  },

  imageText: {
    type: 'imageText',
    label: 'Photo and text',
    description: 'A photo beside a heading, text and a link.',
    group: 'content',
    titleField: 'title',
    fields: [
      { ...TITLE, required: true },
      { kind: 'textarea', key: 'lede', label: 'Opening line', max: 300, inline: true, help: 'Optional. Shown larger, in italics.' },
      BODY,
      { kind: 'link', key: 'link', label: 'Link below' },
      { kind: 'image', key: 'image', label: 'Photo' },
      { kind: 'text', key: 'imageAlt', label: 'Photo description', max: 160, help: 'For people who cannot see the photo.' },
    ],
    layout: { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: 'A heading', lede: '', body: 'A few sentences about this.', link: link(), image: '', imageAlt: '' }),
  },

  features: {
    type: 'features',
    label: 'Columns',
    description: 'A row of short points, each with a title, text, optional photo and link.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      { kind: 'toggle', key: 'numbered', label: 'These are steps, in order' },
      {
        kind: 'list',
        key: 'items',
        label: 'Columns',
        itemLabel: 'Column',
        min: 1,
        max: 8,
        fields: [
          { kind: 'text', key: 'title', label: 'Title', max: 60, inline: true },
          { kind: 'textarea', key: 'text', label: 'Text', max: 400, inline: true },
          { kind: 'image', key: 'image', label: 'Photo' },
          { kind: 'link', key: 'link', label: 'Link' },
        ],
      },
    ],
    layout: { style: 'cards', columns: '3', ratio: 'landscape', rhythm: 'even', align: 'left', tone: 'plain', spacing: 'M' },
    defaults: () => ({
      title: 'A heading',
      numbered: false,
      items: [1, 2, 3].map((n) => ({ title: `Point ${n}`, text: 'A line or two.', image: '', link: link() })),
    }),
    // Style "People": round photos, a name and a role. Style "Logos": each column's photo is a logo,
    // its title the logo's name (read out instead of the picture), with no text.
    starters: [
      {
        id: 'people',
        label: 'People',
        description: 'The team: a round photo, a name and a line about each person.',
        layout: { style: 'people', columns: '3', align: 'center' },
        content: () => ({
          title: 'Who we are',
          numbered: false,
          items: [1, 2, 3].map((n) => ({ title: `Name ${n}`, text: 'What they do here.', image: '', link: link() })),
        }),
      },
      {
        id: 'logos',
        label: 'Logos',
        description: 'A row of logos: partners, suppliers, or where you have been featured.',
        layout: { style: 'logos', columns: '4', align: 'center', spacing: 'S' },
        content: () => ({
          title: 'As seen in',
          numbered: false,
          items: [1, 2, 3, 4].map((n) => ({ title: `Name ${n}`, text: '', image: '', link: link() })),
        }),
      },
    ],
  },

  gallery: {
    type: 'gallery',
    label: 'Photo gallery',
    description: 'A grid of photos, with optional captions.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      {
        kind: 'list',
        key: 'photos',
        label: 'Photos',
        itemLabel: 'Photo',
        min: 1,
        max: 24,
        fields: [
          { kind: 'image', key: 'image', label: 'Photo', required: true },
          { kind: 'text', key: 'alt', label: 'Description', max: 160 },
          { kind: 'text', key: 'caption', label: 'Caption', max: 120, inline: true },
        ],
      },
    ],
    layout: { columns: '3', ratio: 'portrait', width: 'wide', tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: '', photos: [] }),
  },

  video: {
    type: 'video',
    label: 'Video',
    description: 'A YouTube or Vimeo video. It loads only when someone presses play.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      { kind: 'text', key: 'url', label: 'Video link', max: 300, required: true, placeholder: 'https://youtu.be/…', help: 'Paste the link from the video’s Share button on YouTube or Vimeo. A time in the link (t=) starts it there.' },
      {
        kind: 'select',
        key: 'shape',
        label: 'Video shape',
        options: [
          { value: 'wide', label: 'Wide' },
          { value: 'tall', label: 'Tall (phone)' },
        ],
      },
      { kind: 'image', key: 'cover', label: 'Cover photo', help: 'Shown until someone presses play. Without one, a plain frame with the heading.' },
      { kind: 'textarea', key: 'caption', label: 'Caption', max: 300, inline: true },
    ],
    layout: { width: 'wide', align: 'left', tone: 'plain', spacing: 'M' },
    check: (c, strict) => {
      const url = typeof c.url === 'string' ? c.url : '';
      // Drafts save while the link is still being typed; the preview shows when it cannot be played.
      if (!url || !strict) return null;
      return parseVideo(url) ? null : 'that is not a YouTube or Vimeo link. Copy it from the video’s Share button.';
    },
    defaults: () => ({ title: '', url: '', shape: 'wide', cover: '', caption: '' }),
  },

  quote: {
    type: 'quote',
    label: 'Quote',
    description: 'A large quote, with an optional name and buttons.',
    group: 'content',
    titleField: 'text',
    fields: [
      { kind: 'textarea', key: 'text', label: 'Quote', max: 300, required: true, inline: true },
      { kind: 'text', key: 'cite', label: 'Who said it', max: 80, inline: true },
      { kind: 'link', key: 'primary', label: 'Button' },
      { kind: 'link', key: 'secondary', label: 'Second button' },
    ],
    layout: { textSize: 'L', align: 'center', tone: 'plain', spacing: 'L' },
    defaults: () => ({ text: 'A line worth remembering.', cite: '', primary: link(), secondary: link() }),
  },

  reviews: {
    type: 'reviews',
    label: 'Reviews',
    description: 'What customers say: a few short quotes with a name and stars.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      {
        kind: 'list',
        key: 'items',
        label: 'Reviews',
        itemLabel: 'Review',
        min: 1,
        max: 12,
        fields: [
          { kind: 'textarea', key: 'text', label: 'What they said', max: 500, required: true, inline: true },
          { kind: 'text', key: 'name', label: 'Name', max: 60, inline: true, help: 'Only what they agreed to share, such as a first name.' },
          { kind: 'text', key: 'detail', label: 'Where it is from', max: 60, inline: true, help: 'Optional, for example “Google review” or “Wedding, June 2026”.' },
          {
            kind: 'select',
            key: 'stars',
            label: 'Stars',
            options: [
              { value: '', label: 'No stars' },
              { value: '5', label: '5' },
              { value: '4', label: '4' },
              { value: '3', label: '3' },
              { value: '2', label: '2' },
              { value: '1', label: '1' },
            ],
          },
        ],
      },
      { kind: 'link', key: 'link', label: 'Link below', help: 'Optional, for example to all your reviews on Google.' },
    ],
    layout: { columns: '3', align: 'left', tone: 'soft', spacing: 'M' },
    defaults: () => ({
      title: 'What people say',
      items: [1, 2, 3].map((n) => ({ text: 'A sentence or two a customer wrote about you.', name: `Customer ${n}`, detail: '', stars: '5' })),
      link: link(),
    }),
  },

  priceList: {
    type: 'priceList',
    label: 'Price list',
    description: 'Services or dishes with a short line and a price, in groups if you like.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      { kind: 'textarea', key: 'intro', label: 'Text under the heading', max: 300, inline: true },
      {
        kind: 'list',
        key: 'items',
        label: 'Prices',
        itemLabel: 'Item',
        min: 1,
        max: 80,
        fields: [
          { kind: 'text', key: 'heading', label: 'Group heading above this item', max: 60, inline: true, help: 'Optional. Starts a new group, for example “Haircuts” or “Starters”.' },
          { kind: 'text', key: 'name', label: 'Name', max: 80, required: true, inline: true },
          { kind: 'textarea', key: 'text', label: 'Short line', max: 200, inline: true },
          { kind: 'text', key: 'price', label: 'Price', max: 30, inline: true, help: 'As it should read: “$25”, “from $40”, “$12 / $18”.' },
        ],
      },
      { kind: 'textarea', key: 'note', label: 'Note under the list', max: 300, inline: true, help: 'Optional, for example “Prices include tax.”' },
    ],
    layout: { columns: '1', width: 'narrow', align: 'left', tone: 'plain', spacing: 'M' },
    layoutLabels: { columns: 'Groups side by side' },
    defaults: () => ({
      title: 'Prices',
      intro: '',
      items: [
        { heading: '', name: 'First item', text: 'A short line about it.', price: '$25' },
        { heading: '', name: 'Second item', text: 'A short line about it.', price: '$40' },
        { heading: '', name: 'Third item', text: '', price: 'from $60' },
      ],
      note: '',
    }),
  },

  hours: {
    type: 'hours',
    label: 'Hours and location',
    description: 'When you are open, the address and phone, and a map that loads when someone asks for it.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      {
        kind: 'list',
        key: 'hours',
        label: 'Opening hours',
        itemLabel: 'Line',
        min: 0,
        max: 10,
        fields: [
          { kind: 'text', key: 'days', label: 'Days', max: 40, required: true, inline: true, placeholder: 'Monday – Friday' },
          { kind: 'text', key: 'time', label: 'Hours', max: 60, inline: true, placeholder: '11 am – 9 pm, or Closed' },
        ],
      },
      { kind: 'textarea', key: 'note', label: 'Note under the hours', max: 300, inline: true, help: 'Optional, for example holiday hours or “Kitchen closes at 8:30”.' },
      { kind: 'textarea', key: 'address', label: 'Address', max: 200, inline: true },
      { kind: 'text', key: 'phone', label: 'Phone', max: 30, inline: true, help: 'Shown as written. On a phone, tapping it calls.' },
      { kind: 'geo', key: 'pin', label: 'Place on the map', help: 'Optional. Search for the address and pick the right place; without it, no map is shown.' },
    ],
    layout: { imageSide: 'right', ratio: 'square', tone: 'plain', spacing: 'M' },
    layoutLabels: { imageSide: 'Map side', ratio: 'Map shape' },
    defaults: () => ({
      title: 'Hours and location',
      hours: [
        { days: 'Monday – Friday', time: '11 am – 9 pm' },
        { days: 'Saturday – Sunday', time: '10 am – 10 pm' },
      ],
      note: '',
      address: '',
      phone: '',
      pin: '',
    }),
  },

  newsletter: {
    type: 'newsletter',
    label: 'Email sign-up',
    description: 'A box where visitors join your email list. Each address is confirmed by email first.',
    group: 'content',
    titleField: 'title',
    maxPerPage: 1,
    fields: [
      TITLE,
      { kind: 'textarea', key: 'text', label: 'Text', max: 300, inline: true, help: 'Say what you will send and how often, for example “New pieces and classes, about once a month.”' },
      { kind: 'text', key: 'button', label: 'Button', max: 30, inline: true },
      { kind: 'text', key: 'done', label: 'After signing up', max: 200, help: 'Shown in place of the box once someone signs up.' },
    ],
    layout: { width: 'narrow', align: 'center', tone: 'soft', spacing: 'M' },
    defaults: () => ({
      title: 'Join the email list',
      text: 'News and new pieces, now and then. Leave any time.',
      button: 'Sign up',
      done: 'Almost done: check your inbox and click the link to confirm.',
    }),
  },

  faq: {
    type: 'faq',
    label: 'Questions',
    description: 'Questions that open to show their answer.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      {
        kind: 'list',
        key: 'items',
        label: 'Questions',
        itemLabel: 'Question',
        min: 1,
        max: 30,
        fields: [
          { kind: 'text', key: 'q', label: 'Question', max: 160, required: true, inline: true },
          { kind: 'rich', key: 'a', label: 'Answer', max: 1500, required: true },
        ],
      },
    ],
    layout: { width: 'narrow', tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: 'Questions', items: [{ q: 'How long does a piece take?', a: 'Write the answer here.' }] }),
  },

  cta: {
    type: 'cta',
    label: 'Call to action',
    description: 'A short heading and one or two buttons.',
    group: 'content',
    titleField: 'title',
    fields: [
      { ...TITLE, required: true },
      { kind: 'textarea', key: 'text', label: 'Text', max: 300, inline: true },
      { kind: 'link', key: 'primary', label: 'Button' },
      { kind: 'link', key: 'secondary', label: 'Second button' },
    ],
    layout: { align: 'center', tone: 'soft', spacing: 'L' },
    defaults: () => ({ title: 'Have something in mind?', text: '', primary: link('Ask about a bespoke piece', '/custom'), secondary: link() }),
  },

  contact: {
    type: 'contact',
    label: 'Request form',
    description: 'The form people use to ask about a bespoke piece or a repair.',
    group: 'content',
    titleField: 'title',
    maxPerPage: 1,
    fields: [TITLE, { kind: 'textarea', key: 'text', label: 'Text', max: 400, inline: true }],
    layout: { width: 'narrow', tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: 'Ask about a piece', text: '' }),
  },

  buttons: {
    type: 'buttons',
    label: 'Buttons',
    description: 'One to three buttons in a row, with no heading.',
    group: 'content',
    titleField: 'title',
    fields: [
      {
        kind: 'list',
        key: 'items',
        label: 'Buttons',
        itemLabel: 'Button',
        min: 1,
        max: 3,
        fields: [
          { kind: 'link', key: 'link', label: 'Button' },
          {
            kind: 'select',
            key: 'style',
            label: 'Look',
            options: [
              { value: 'solid', label: 'Filled' },
              { value: 'outline', label: 'Outline' },
            ],
          },
        ],
      },
      {
        kind: 'select',
        key: 'place',
        label: 'Place',
        options: [
          { value: 'center', label: 'Centre' },
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
        ],
      },
    ],
    layout: { width: 'wide', tone: 'plain', spacing: 'S' },
    defaults: () => ({ items: [{ link: link('Ask about a bespoke piece', '/custom'), style: 'solid' }], place: 'center' }),
  },

  linkList: {
    type: 'linkList',
    label: 'Link list',
    description: 'Big buttons one under another: a links page for the link in your social bio.',
    group: 'content',
    fields: [
      {
        kind: 'list',
        key: 'items',
        label: 'Links',
        itemLabel: 'Link',
        min: 1,
        max: 8,
        fields: [{ kind: 'link', key: 'link', label: 'Button' }],
      },
    ],
    layout: { width: 'narrow', tone: 'plain', spacing: 'S' },
    defaults: () => ({ items: [{ link: link('Shop', '/') }, { link: link('Get in touch', '/custom#form') }] }),
  },

  photo: {
    type: 'photo',
    label: 'Photo',
    description: 'One photo on its own, with an optional caption.',
    group: 'content',
    titleField: 'caption',
    fields: [
      { kind: 'image', key: 'image', label: 'Photo' },
      { kind: 'text', key: 'imageAlt', label: 'Photo description', max: 160, help: 'For people who cannot see the photo. Leave empty if it is only decoration.' },
      { kind: 'textarea', key: 'caption', label: 'Caption', max: 300, inline: true },
    ],
    layout: { width: 'wide', ratio: 'landscape', tone: 'plain', spacing: 'M' },
    defaults: () => ({ image: '', imageAlt: '', caption: '' }),
  },

  scene: {
    type: 'scene',
    label: 'Scene',
    description: 'A big picture people click to get around: each spot on it, like a barn or a tool, opens a page.',
    group: 'content',
    titleField: 'title',
    fields: [
      { ...TITLE, help: 'What the page is about. Search engines and screen readers use it even when it is not shown.' },
      {
        kind: 'select',
        key: 'heading',
        label: 'Heading',
        options: [
          { value: 'above', label: 'Above the picture' },
          { value: 'hidden', label: 'Not shown' },
        ],
      },
      { kind: 'image', key: 'image', label: 'Picture' },
      { kind: 'text', key: 'imageAlt', label: 'Picture description', max: 200, help: 'What the whole scene shows, for people who cannot see it: “A small farm at sunrise: a red barn, a farm stand, …”' },
      { kind: 'text', key: 'video', label: 'Moving picture', max: 300, help: 'Optional: a short silent loop of the same picture with the camera still (an .mp4 address starting with /), so the spots stay on their objects. The picture shows while it loads and for anyone whose device asks for less motion.' },
      {
        kind: 'select',
        key: 'shape',
        label: 'Picture shape',
        help: 'Pick the shape your picture has, so every spot stays on its object.',
        options: [
          { value: '16:9', label: '16:9' },
          { value: '3:2', label: '3:2' },
          { value: '4:3', label: '4:3' },
          { value: '21:9', label: 'Extra wide' },
        ],
      },
      {
        kind: 'list',
        key: 'spots',
        label: 'Spots',
        itemLabel: 'Spot',
        min: 1,
        max: 12,
        fields: [
          { kind: 'link', key: 'link', label: 'Opens' },
          { kind: 'area', key: 'area', label: 'Place on the picture', help: 'From the left and from the top, then its width and height, all in percent of the picture. The pin is where a phone shows its number.' },
        ],
      },
      {
        kind: 'select',
        key: 'labels',
        label: 'Spot names',
        options: [
          { value: 'hover', label: 'When pointed at' },
          { value: 'always', label: 'Always shown' },
        ],
      },
    ],
    layout: { width: 'full', tone: 'plain', spacing: 'none' },
    defaults: () => ({
      title: '',
      heading: 'above',
      image: '',
      imageAlt: '',
      video: '',
      shape: '16:9',
      spots: [{ link: link('About us', '/maker'), area: NEW_AREA }],
      labels: 'hover',
    }),
    check: (c, strict) => {
      const spots = Array.isArray(c.spots) ? (c.spots as { link?: LinkValue }[]) : [];
      const names = spots.map((sp) => sp.link?.label.trim().toLowerCase() ?? '');
      // Every spot is a link with words: the words are its label, its pin's list entry and its name for screen readers.
      if (strict && names.some((n, i) => !n || !spots[i].link?.href)) return 'every spot needs words and a page it opens.';
      if (names.some((n, i) => n && names.indexOf(n) !== i)) return 'two spots have the same words; give each its own.';
      return null;
    },
  },

  map: {
    type: 'map',
    label: 'Map',
    description: 'Where a place is, on an open map. It loads only when someone presses Show map.',
    group: 'content',
    titleField: 'title',
    fields: [
      TITLE,
      { kind: 'geo', key: 'pin', label: 'Find the place', required: true, help: 'Search for the address, then pick the right place from the list.' },
      { kind: 'textarea', key: 'address', label: 'Address shown under the map', max: 200, inline: true, help: 'Optional. Shown as written, for people who would rather read it.' },
    ],
    layout: { width: 'wide', ratio: 'cinema', tone: 'plain', spacing: 'M' },
    layoutLabels: { ratio: 'Map shape' },
    defaults: () => ({ title: 'Find us', pin: '', address: '' }),
  },

  divider: {
    type: 'divider',
    label: 'Divider',
    description: 'A thin line across the page, with a little room around it.',
    group: 'content',
    fields: [
      {
        kind: 'select',
        key: 'style',
        label: 'Line',
        options: [
          { value: 'line', label: 'Plain' },
          { value: 'ornament', label: 'With a diamond' },
        ],
      },
    ],
    layout: { width: 'wide', spacing: 'S' },
    defaults: () => ({ style: 'line' }),
  },

  spacer: {
    type: 'spacer',
    label: 'Space',
    description: 'Empty room between sections, with an optional thin line.',
    group: 'content',
    fields: [{ kind: 'toggle', key: 'line', label: 'Show a thin line' }],
    layout: { spacing: 'M' },
    defaults: () => ({ line: true }),
  },

  // ── From the shop: these show live data, so the owner only sets headings and layout ──────────

  menuHero: {
    type: 'menuHero',
    label: 'This season',
    description: 'The current menu’s name, dates and its signature piece. Between seasons, a short note instead.',
    group: 'shop',
    maxPerPage: 1,
    fields: [
      { kind: 'text', key: 'button', label: 'Button', max: 40, inline: true },
      { kind: 'text', key: 'betweenTitle', label: 'Heading between seasons', max: 90, help: 'Shown when there is no current menu.' },
      { kind: 'textarea', key: 'betweenText', label: 'Text between seasons', max: 300 },
    ],
    layout: { imageSide: 'right', height: 'L', tone: 'plain', spacing: 'M' },
    defaults: () => ({
      button: 'See the menu',
      betweenTitle: 'A new menu is on its way',
      betweenText: 'The next season’s pieces are being made. Past menus are still here to browse.',
    }),
  },

  menuCard: {
    type: 'menuCard',
    label: 'Menu card',
    description: 'The current menu, course by course, with prices and stars.',
    group: 'shop',
    maxPerPage: 1,
    fields: [],
    layout: { tone: 'glow', spacing: 'L' },
    defaults: () => ({}),
  },

  products: {
    type: 'products',
    label: 'Products',
    description: 'The current collection as a grid of cards: photo, name and price, each opening its product page. Each category gets its own row.',
    group: 'shop',
    titleField: 'title',
    maxPerPage: 1,
    fields: [
      TITLE,
      { kind: 'textarea', key: 'intro', label: 'Text under the heading', max: 300, inline: true },
    ],
    layout: { columns: '3', ratio: 'square', tone: 'plain', spacing: 'L' },
    defaults: () => ({ title: 'Shop', intro: '' }),
  },

  classes: {
    type: 'classes',
    label: 'Classes',
    description: 'Your classes and courses with their next date and price, each opening its booking page.',
    group: 'shop',
    titleField: 'title',
    maxPerPage: 1,
    fields: [
      TITLE,
      { kind: 'textarea', key: 'intro', label: 'Text under the heading', max: 300, inline: true },
      { kind: 'text', key: 'linkLabel', label: 'Link to all classes', max: 40, inline: true },
    ],
    layout: { columns: '3', ratio: 'landscape', tone: 'plain', spacing: 'L' },
    defaults: () => ({ title: 'Classes', intro: '', linkLabel: 'All classes' }),
  },

  pieceGallery: {
    type: 'pieceGallery',
    label: 'Pieces gallery',
    description: 'Large photos of this season’s pieces, the signature piece first.',
    group: 'shop',
    titleField: 'title',
    maxPerPage: 1,
    fields: [TITLE],
    layout: { tone: 'plain', spacing: 'M' },
    defaults: () => ({ title: 'A closer look' }),
  },

  guestBook: {
    type: 'guestBook',
    label: 'Guest book',
    description: 'Star rating, order count and quotes buyers agreed to share.',
    group: 'shop',
    titleField: 'title',
    maxPerPage: 1,
    fields: [
      TITLE,
      {
        kind: 'select',
        key: 'count',
        label: 'Quotes shown',
        options: [
          { value: '3', label: '3' },
          { value: '6', label: '6' },
        ],
      },
    ],
    layout: { columns: '3', tone: 'soft', spacing: 'M' },
    defaults: () => ({ title: 'From the guest book', count: '3' }),
  },

  pastMenus: {
    type: 'pastMenus',
    label: 'Past menus',
    description: 'Cards for earlier seasons.',
    group: 'shop',
    titleField: 'title',
    maxPerPage: 1,
    fields: [TITLE, { kind: 'text', key: 'linkLabel', label: 'Link to all', max: 40, inline: true }],
    layout: { tone: 'plain', spacing: 'L' },
    defaults: () => ({ title: 'Past menus', linkLabel: 'All past menus' }),
  },

  // ── A page's own part. Each is on one kind of page only, and cannot be hidden or deleted. ──────

  core: {
    type: 'core',
    label: 'The page itself',
    description: 'The part of this page the shop runs: the cart, the checkout, the policy text, the sign-in form.',
    group: 'shop',
    scope: ['fixed'],
    required: true,
    fields: [],
    layout: {},
    defaults: () => ({}),
  },

  pieceMain: {
    type: 'pieceMain',
    label: 'Photos and Add to cart',
    description: 'The piece’s photos, name, price, options and Add to cart.',
    group: 'shop',
    scope: ['piece'],
    required: true,
    fields: [
      { kind: 'toggle', key: 'showInfo', label: 'Show About, Material and care, and Shipping under Add to cart' },
      { kind: 'rich', key: 'shipping', label: 'Shipping and pickup text', max: 600, help: 'The same on every piece. [Shipping details](/shipping) makes a link.' },
    ],
    layout: { imageSide: 'left' },
    defaults: () => ({ showInfo: true, shipping: '' }),
  },

  pieceReviews: {
    type: 'pieceReviews',
    label: 'Piece reviews',
    description: 'This piece’s reviews from the guest book, and a Write a review button for its buyers.',
    group: 'shop',
    scope: ['piece'],
    maxPerPage: 1,
    titleField: 'title',
    fields: [TITLE],
    layout: {},
    defaults: () => ({ title: 'From the guest book' }),
  },

  pieceMore: {
    type: 'pieceMore',
    label: 'More from this menu',
    description: 'Three other pieces from the same menu.',
    group: 'shop',
    scope: ['piece'],
    maxPerPage: 1,
    fields: [{ kind: 'text', key: 'prefix', label: 'Heading, before the menu name', max: 40, help: 'For example “Also on” shows as “Also on The Winter Menu”.' }],
    layout: {},
    defaults: () => ({ prefix: 'Also on' }),
  },

  pastMenuCard: {
    type: 'pastMenuCard',
    label: 'The menu card',
    description: 'The past menu, course by course.',
    group: 'shop',
    scope: ['pastMenu'],
    required: true,
    fields: [{ kind: 'rich', key: 'after', label: 'Text under the card', max: 400 }],
    layout: {},
    defaults: () => ({ after: '' }),
  },

  menusIndex: {
    type: 'menusIndex',
    label: 'The list of menus',
    description: 'The menu served now and every past menu.',
    group: 'shop',
    scope: ['menus'],
    required: true,
    titleField: 'title',
    fields: [
      { ...TITLE, required: true },
      { kind: 'textarea', key: 'intro', label: 'Text under the heading', max: 400, inline: true },
      { kind: 'textarea', key: 'empty', label: 'Shown before there are past menus', max: 200 },
    ],
    layout: {},
    defaults: () => ({ title: 'Past menus', intro: '', empty: '' }),
  },

  bespokeIntro: {
    type: 'bespokeIntro',
    label: 'Request form and steps',
    description: 'The heading, how it works, and the request form.',
    group: 'shop',
    scope: ['custom'],
    required: true,
    titleField: 'title',
    fields: [
      { ...TITLE, required: true },
      { kind: 'textarea', key: 'intro', label: 'Text under the heading', max: 400, inline: true },
      {
        kind: 'list',
        key: 'steps',
        label: 'Steps',
        itemLabel: 'Step',
        min: 0,
        max: 5,
        fields: [
          { kind: 'text', key: 'title', label: 'Title', max: 60, inline: true },
          { kind: 'textarea', key: 'text', label: 'Text', max: 300, inline: true },
        ],
      },
    ],
    layout: { imageSide: 'right' },
    defaults: () => ({ title: 'Bespoke pieces & repairs', intro: '', steps: [] }),
  },
};

/** Section types whose heading can be the page's main heading (h1). */
/** Section types that carry the page's own main heading (h1), wherever they sit on the page. */
export const OWNS_H1 = new Set(['menuHero', 'core', 'pieceMain', 'pastMenuCard', 'menusIndex', 'bespokeIntro']);

export const HEADING_FIELD: Record<string, string> = {
  hero: 'title',
  text: 'title',
  imageText: 'title',
  features: 'title',
  gallery: 'title',
  video: 'title',
  map: 'title',
  scene: 'title',
  faq: 'title',
  reviews: 'title',
  priceList: 'title',
  hours: 'title',
  newsletter: 'title',
  classes: 'title',
  cta: 'title',
  contact: 'title',
  pieceGallery: 'title',
  guestBook: 'title',
  pastMenus: 'title',
};
