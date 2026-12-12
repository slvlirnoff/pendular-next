/**
 * Page trimming (probe 1: desk pages averaged 14k characters, the sidebar repeated on every look).
 * Link targets and cursor marks go; a label that only repeats its parent's name goes; the desk menu
 * is folded unless asked for (`menu`); long tables keep 20 rows and say how many more there are.
 */
const ind = (l) => l.length - l.trimStart().length;

export function trim(tree, { menu = false } = {}) {
  // Pass 1: line by line.
  const lines = [];
  const parents = [];
  for (const raw of tree.split('\n')) {
    if (/^\s*- \/url:/.test(raw)) continue;
    const l = raw.replace(/ \[cursor=pointer\]/g, '');
    const n = ind(l);
    while (parents.length && parents.at(-1).n >= n) parents.pop();
    const parent = parents.at(-1)?.l ?? '';
    const g = /^\s*- (?:generic|text)(?: \[ref=[^\]]+\])?: "?(.*?)"?$/.exec(l);
    const pname = /"([^"]*)"/.exec(parent)?.[1] ?? '';
    if (g && g[1] && pname && pname.includes(g[1])) continue;
    lines.push(l);
    parents.push({ n, l });
  }
  // Pass 2: fold the menu, cut long tables.
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!menu && /^\s*- navigation\b/.test(l)) {
      const n = ind(l);
      let j = i + 1;
      while (j < lines.length && ind(lines[j]) > n) j++;
      out.push(`${' '.repeat(n)}- navigation (menu folded: use "menu" to see it)`);
      i = j - 1;
      continue;
    }
    if (/^\s*- rowgroup\b/.test(l)) {
      const n = ind(l);
      out.push(l);
      let rows = 0;
      let j = i + 1;
      while (j < lines.length && ind(lines[j]) > n) {
        if (ind(lines[j]) === n + 2 && /^\s*- row\b/.test(lines[j])) rows++;
        if (rows <= 20) out.push(lines[j]);
        j++;
      }
      if (rows > 20) out.push(`${' '.repeat(n + 2)}- … ${rows - 20} more rows (use the page's filters, search or pager)`);
      i = j - 1;
      continue;
    }
    out.push(l);
  }
  return out.join('\n');
}
