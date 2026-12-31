export function withQuery(path: string, params: Record<string, string | null | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value != null) query.append(key, value);
  }
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}
