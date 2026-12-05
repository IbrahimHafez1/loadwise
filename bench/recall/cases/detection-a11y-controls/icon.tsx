// A design-system icon that names itself from a lookup table.
const titles: Record<string, string> = { close: 'Close', undo: 'Undo' };

export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={titles[name]}>
      <use href={`#icon-${name}`} />
    </svg>
  );
}
