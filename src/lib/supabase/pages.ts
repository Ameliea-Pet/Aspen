// Preserve whole-list filters across PostgREST row limits. Callers supply a stable
// unique ordering and create a fresh query builder for each inclusive range.
export async function readPages<T>(
  query: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>,
  size = 200,
) {
  const data: T[] = [];
  while (true) {
    const page = await query(data.length, data.length + size - 1);
    if (page.error || !page.data) return { data: [], error: page.error ?? new Error("No query result") };
    data.push(...page.data);
    if (!page.data.length || (page.count != null ? data.length >= page.count : page.data.length < size))
      return { data, error: null };
  }
}

export function groupByKey<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}
