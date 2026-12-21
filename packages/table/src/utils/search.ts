/** Keep the query literal. The request adapter encodes it for transport. */
export function preprocessSearch(searchTerm: string): string {
  return searchTerm.trim();
}