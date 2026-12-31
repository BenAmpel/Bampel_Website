// The order of the search results on top of Fuse's. Every row Fuse ranked keeps its place except where a rule says so.
// 1. A query that is exactly a venue's name or short form ("MISQ", "MIS Quarterly"; the "venues" of a paper row, from
//    layouts/index.json) puts all of that venue's papers first, newest first, also those Fuse did not return.
// 2. A main page (a row with "names") has a short description that gives Fuse many stray fuzzy hits (Teaching led an
//    author query), so it stays only when every word of the query is really in its title, description or names.
// 3. A query that is exactly a page's name ("CV", "Lab", "Pathway Finder") puts that page first.
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();

export function pinNamedPages(query, results, rows) {
  const q = norm(query);
  const words = q.split(' ');
  const mentions = (page) => {
    const text = norm([page.title, page.summary, ...page.names].join(' '));
    return words.every((word) => text.includes(word));
  };
  const named = rows.filter((row) => row.names?.some((name) => norm(name) === q));
  const papers = rows
    .filter((row) => row.venues?.some((name) => norm(name) === q))
    .sort((a, b) => b.date - a.date || a.title.localeCompare(b.title));
  const pinned = [...named, ...papers];
  const rest = results.filter(({item}) => !pinned.includes(item) && (!item.names || mentions(item)));
  return [...pinned.map((item) => ({item})), ...rest];
}
