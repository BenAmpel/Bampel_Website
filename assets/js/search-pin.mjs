// How the main pages (the index rows with "names", from layouts/index.json) sit among the other results. Every other
// row keeps Fuse's order.
// 1. A page's short description gives Fuse many stray fuzzy hits (Teaching led an author query), so a page row stays
//    only when every word of the query is really in its title, description or names.
// 2. A query that is exactly a page's name ("CV", "Lab", "Pathway Finder") puts that page first.
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();

export function pinNamedPages(query, results, pages) {
  const q = norm(query);
  const words = q.split(' ');
  const mentions = (page) => {
    const text = norm([page.title, page.summary, ...page.names].join(' '));
    return words.every((word) => text.includes(word));
  };
  const named = pages.filter((page) => page.names.some((name) => norm(name) === q));
  const rest = results.filter(({item}) => !item.names || (!named.includes(item) && mentions(item)));
  return [...named.map((item) => ({item})), ...rest];
}
