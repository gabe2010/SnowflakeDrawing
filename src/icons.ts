const paths: Record<string, string> = {
  pen: 'M15.5 4.5l4 4L9 19l-5 1 1-5z M13.5 6.5l4 4',
  eraser: 'M9 20h11 M4.6 14.6l8.8-8.8a2 2 0 0 1 2.8 0l2.4 2.4a2 2 0 0 1 0 2.8L11 19.6H9.4l-4.8-4.8a.7.7 0 0 1 0-.2z M9 10.2l5.2 5.2',
  undo: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  clear: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  download: 'M12 4v11 M7 10l5 5 5-5 M5 20h14',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
};

export function icon(name: string): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

/** A little star with `n` arms pointing out from the centre, first arm straight up. */
export function spokes(n: number, withTips = false): string {
  let d = '';
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 + (Math.PI * 2 * k) / n;
    const x = 12 + Math.cos(a) * 9;
    const y = 12 + Math.sin(a) * 9;
    d += `M12 12L${x.toFixed(2)} ${y.toFixed(2)}`;
    if (withTips) {
      // small V at two-thirds along each arm, like a snowflake branch
      const r = 6;
      const bx = 12 + Math.cos(a) * r;
      const by = 12 + Math.sin(a) * r;
      for (const s of [-1, 1]) {
        const b = a + s * 0.75;
        d += `M${bx.toFixed(2)} ${by.toFixed(2)}L${(bx + Math.cos(b) * 3).toFixed(2)} ${(by + Math.sin(b) * 3).toFixed(2)}`;
      }
    }
  }
  return `<path d="${d}"/>`;
}

export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon!);
  });
}
