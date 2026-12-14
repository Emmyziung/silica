export function resultHref(path: string, termId?: string, filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters);
  if (termId) query.set("term", termId);
  return query.size ? path + "?" + query : path;
}
