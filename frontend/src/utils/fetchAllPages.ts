// Load every page of a paged list (for printing the whole filtered list, not just the page on
// screen), stopping after maxPages so a very long list cannot freeze the browser.
export async function fetchAllPages<T>(
  load: (page: number) => Promise<{ items: T[]; pages: number }>,
  maxPages: number,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let page = 1;
  let pages = 1;
  do {
    const result = await load(page);
    items.push(...result.items);
    pages = result.pages;
    page += 1;
  } while (page <= pages && page <= maxPages);
  return { items, truncated: pages > maxPages };
}
