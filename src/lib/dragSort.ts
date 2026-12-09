import { useState, type DragEvent } from 'react';

/** Neue Reihenfolge: `from` vor bzw. hinter `to` einsortieren */
export function moveId(ids: string[], from: string, to: string, after: boolean): string[] {
  if (from === to) return ids;
  const rest = ids.filter((x) => x !== from);
  const i = rest.indexOf(to);
  if (i < 0) return ids;
  rest.splice(after ? i + 1 : i, 0, from);
  return rest;
}

/**
 * Sortieren per Drag-and-Drop (HTML5). Liefert für jedes Element die nötigen
 * Props; `axis` bestimmt, ob die vordere/hintere Hälfte links/rechts oder oben/unten liegt.
 */
export function useDragSort(ids: string[], onReorder: (ids: string[]) => void, axis: 'x' | 'y' = 'y') {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const half = (e: DragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return axis === 'x' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
  };
  const itemProps = (id: string) => ({
    draggable: true,
    'data-drag-id': id,
    className: dragging === id ? 'dragging' : over?.id === id && dragging ? (over.after ? 'drop-after' : 'drop-before') : '',
    onDragStart: (e: DragEvent<HTMLElement>) => {
      setDragging(id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-feedspace-sort', id);
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const after = half(e);
      if (over?.id !== id || over.after !== after) setOver({ id, after });
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!dragging) return;
      e.preventDefault();
      const next = moveId(ids, dragging, id, half(e));
      setDragging(null);
      setOver(null);
      if (next.join() !== ids.join()) onReorder(next);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
  });
  return { itemProps, dragging };
}
