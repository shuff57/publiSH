// Where "/#menu" (the header's Shop link, "Back to the shop") lands on a page: the menu card if it has one, else its
// products, else its gallery of pieces. Pure; lib/home-shop.ts asks it about Home.
const KINDS = ['menuCard', 'products', 'pieceGallery'];

export function shopSection(doc: { sections: readonly { id: string; type: string; hidden?: boolean }[] }): string | null {
  for (const kind of KINDS) {
    const sec = doc.sections.find((s) => s.type === kind && !s.hidden);
    if (sec) return sec.id;
  }
  return null;
}
