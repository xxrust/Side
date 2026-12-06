const fold = text => text.normalize('NFKC').toLocaleLowerCase().trim();

function matchQuality(name, query) {
  if (!query) return 0;
  if (name === query) return 4;
  if (name.startsWith(query)) return 3;
  if (name.includes(query)) return 2;
  let index = 0;
  for (const ch of query) {
    index = name.indexOf(ch, index);
    if (index < 0) return -1;
    index++;
  }
  return 1;
}

export function aliasSuggestions(history, kind, input) {
  const query = fold(input);
  return (history?.[kind] || []).map(entry => ({...entry, quality:matchQuality(fold(entry.name), query)}))
    .filter(item => item.quality >= 0)
    .sort((a,b) => b.quality-a.quality || b.count-a.count || b.lastUsed-a.lastUsed)
    .slice(0,9).map(item => item.name);
}

export function rememberAlias(history, kind, name) {
  if (!name) return;
  const entries = history[kind] || [];
  const index = entries.findIndex(item => item.name === name);
  const count = index < 0 ? 1 : entries.splice(index,1)[0].count + 1;
  entries.unshift({name,count,lastUsed:Date.now()});
  history[kind] = entries;
}
