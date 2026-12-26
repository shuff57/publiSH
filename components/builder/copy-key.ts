/** Ctrl+D (⌘D on a Mac) pressed anywhere but in a box or words being typed. */
export function isCopyKey(e: KeyboardEvent): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'd' || e.defaultPrevented) return false;
  const at = e.target as HTMLElement | null;
  return !at?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]');
}
