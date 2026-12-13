import { foldText } from './fold';

/** Names from the provider list that contain what has been typed so far, for a free-text provider
    field. Starts at two letters; a name typed in full is not offered back. */
export function suggestProviders(names: readonly string[], typed: string): string[] {
  const query = foldText(typed.trim());
  if (query.length < 2) return [];
  return [...new Set(names)].filter((name) => {
    const folded = foldText(name);
    return folded !== query && folded.includes(query);
  });
}
