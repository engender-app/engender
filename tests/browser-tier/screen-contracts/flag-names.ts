/* The flag picker's names, as Rule 2 holds them: every name at --text-xs,
   broken over two lines only at a space or at the soft hyphen its catalogue
   string carries, never past its own flag, with room for two lines in every
   tile so the rows stay even, and read out without the hyphen.
   tests/tools/palette-name-wrap.mjs, whose line and overhang measuring
   this copies (keep the two in step), holds
   the same rule across setup and Settings, five widths and both languages,
   and reads the accessibility tree; this is the part CI runs. */

const SOFT_HYPHEN = '\u00ad';
/* Sub-pixel noise only. The tightest is the boosted Polish "seksualna",
   61.3px in a 61px column at 320px. */
const OVERHANG = 0.5;

function lines(name: HTMLElement) {
  const text = name.firstChild as Text;
  const value = text.textContent ?? '';
  const range = document.createRange();
  const tops: (number | null)[] = [];
  let right = -Infinity;
  for (let i = 0; i < value.length; i++) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    /* A letter that starts a line can also return an empty rect at the end
       of the line before it, and a soft hyphen that breaks returns the
       hyphen it draws, so only painted rects count. */
    const painted = [...range.getClientRects()].filter((rect) => rect.width);
    tops.push(painted.length ? Math.round(painted[painted.length - 1].top) : null);
    for (const rect of painted) if (value[i] !== ' ') right = Math.max(right, rect.right);
  }
  const wrong: string[] = [];
  for (let i = 1; i < value.length; i++) {
    if (tops[i] === null || tops[i - 1] === null || tops[i] === tops[i - 1]) continue;
    if (![value[i], value[i - 1]].includes(' ') && value[i - 1] !== SOFT_HYPHEN) wrong.push(`${value.slice(0, i)}/${value.slice(i)}`);
  }
  return { value, wrong, right };
}

function failures(grid: HTMLElement, label: string) {
  const found: string[] = [];
  const ruler = document.createElement('span');
  ruler.style.fontSize = 'var(--text-xs)';
  grid.append(ruler);
  const xs = getComputedStyle(ruler).fontSize;
  ruler.remove();
  const tiles = new Set<number>();
  for (const button of grid.querySelectorAll<HTMLElement>('[data-palette-pick]')) {
    const name = button.querySelector<HTMLElement>('.swatch-name')!;
    const flag = button.querySelector<HTMLElement>('.swatch-preview')!.getBoundingClientRect();
    const style = getComputedStyle(name);
    const { value, wrong, right } = lines(name);
    const plain = value.replaceAll(SOFT_HYPHEN, '');
    const spoken = button.getAttribute('aria-label') ?? button.textContent ?? '';
    if (style.fontSize !== xs) found.push(`${label}: "${plain}" at ${style.fontSize}, not ${xs}`);
    for (const at of wrong) found.push(`${label}: "${plain}" breaks inside a word as ${at.replaceAll(SOFT_HYPHEN, '')}`);
    if (right - flag.right > OVERHANG) found.push(`${label}: "${plain}" runs ${(right - flag.right).toFixed(1)}px past its flag`);
    if (name.getBoundingClientRect().height < 2 * parseFloat(style.lineHeight) - 0.1) found.push(`${label}: "${plain}" has no room for two lines`);
    if (spoken.includes(SOFT_HYPHEN) || spoken.trim() !== plain) found.push(`${label}: "${plain}" is read out as ${JSON.stringify(spoken)}`);
    tiles.add(Math.round(button.getBoundingClientRect().height * 100));
  }
  if (tiles.size !== 1) found.push(`${label}: tiles of ${tiles.size} heights`);
  return found;
}

/** Throws with every way the grid breaks the rule, so a contract failure
 *  names the flag, the size and the width. The caller mounts the screen
 *  once with the text-size boost off and once with it on: flipped under a
 *  mounted grid in this tier, the names kept 12px while a ruler added
 *  after the flip took 13.5px. */
export function flagNamesHold(root: ParentNode, label: string) {
  const grid = root.querySelector<HTMLElement>('.palette-grid');
  if (!grid) throw new Error(`${label}: no flag grid`);
  const found = failures(grid, label);
  if (found.length) throw new Error(found.join('\n'));
  return true;
}
