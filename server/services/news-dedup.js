const nearInTime = 24 * 60 * 60 * 1000;
const generalWords = new Set([
  'credit', 'credits', 'tokens', 'launch', 'release', 'model', 'models', 'access', 'signup', 'register',
  'official', 'limited', 'offer', 'promo', 'giveaway', 'update',
]);

export const newestNewsFirst = (a, b) => b.publishedAt - a.publishedAt || b.id - a.id;
export const newsQuality = row => row.quality ?? 0;

function titleFeatures(title) {
  const text = title.normalize('NFKC').toLowerCase();
  const grams = new Set();
  let previous;
  for (const character of text.replace(/[^\p{L}\p{N}]/gu, '')) {
    if (previous !== undefined) grams.add(previous + character);
    previous = character;
  }
  const versions = Array.from(text.matchAll(/(?<![a-z0-9])([a-z]+(?:-[a-z]+)*)[- ]?(\d+(?:\.\d+)?)(?![a-z0-9]|\.\d)/g),
    ([, product, version]) => `${product}:${version}`);
  const version = versions[0];
  const keys = [];

  // A release can be paraphrased almost entirely while retaining the product and version.
  if (version && (/(发布|定名|命名|下代|灰测|测试|实测|开放|上线|release|launch|preview|rollout)/.test(text)
    || versions.filter(key => key === version).length > 1)) {
    keys.push(`release:${version}`);
  }
  const freeOffer = /限免|限[时時]免[费費]|免[费費]\s*(?:半[个個]?月|\d+\s*(?:天|周|[个個]?月))|limited.time free|free until/.test(text);
  const creditOffer = /credits?\b|额度|積分|积分/.test(text) && /注册|白嫖|赠|送|免绑|sign.up|register|free/.test(text);
  if (freeOffer || creditOffer) {
    const product = text.match(/[a-z][a-z0-9-]{4,}/g)?.find(word => !generalWords.has(word));
    if (product && freeOffer) keys.push(`free:${product}`);
    if (product && creditOffer) keys.push(`credit:${product}`);
  }
  return { grams, version, keys };
}

function comparableTitles(a, b, intersection) {
  if (a.version && b.version && a.version !== b.version) return false;
  const shorter = Math.min(a.grams.size, b.grams.size);
  const longer = Math.max(a.grams.size, b.grams.size);
  return 2 * intersection / (shorter + longer) >= 0.70
    || (intersection / shorter >= 0.88 && longer / shorter <= 1.8);
}

function betterRepresentative(item, other) {
  return newsQuality(item) - newsQuality(other) || other.publishedAt - item.publishedAt
    || other.firstSeenAt - item.firstSeenAt || other.id - item.id;
}

export function deduplicateNewsItems(items, { countSources = false } = {}) {
  const rows = [...items].sort(newestNewsFirst);
  const parents = rows.map((_, index) => index);
  const exact = new Map();
  const events = new Map();
  const postings = new Map();
  const titles = [];
  const overlaps = new Uint32Array(rows.length);
  const countedFor = new Uint32Array(rows.length);
  let firstRecent = 0;

  function root(index) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }

  function join(a, b) {
    const left = root(a);
    const right = root(b);
    parents[Math.max(left, right)] = Math.min(left, right);
  }

  for (const [index, row] of rows.entries()) {
    const keys = [`item:${row.id}`, `url:${row.urlKey || row.url}`];
    if (row.canonicalId !== null) keys.push(`item:${row.canonicalId}`);
    if (row.titleKey) keys.push(`title:${row.titleKey}`);
    for (const key of keys) {
      if (exact.has(key)) join(index, exact.get(key));
      else exact.set(key, index);
    }

    const title = titleFeatures(row.title);
    titles.push(title);
    for (const key of title.keys) {
      const earlierIndex = events.get(key);
      if (earlierIndex !== undefined && rows[earlierIndex].publishedAt - row.publishedAt <= nearInTime) {
        join(index, earlierIndex);
      } else {
        events.set(key, index);
      }
    }

    if (title.grams.size < 8) continue;
    while (rows[firstRecent].publishedAt - row.publishedAt > nearInTime) firstRecent++;
    const candidates = [];
    const currentTitle = index + 1;
    for (const gram of title.grams) {
      const matches = postings.get(gram) ?? [];
      for (let i = matches.length - 1; i >= 0; i--) {
        const match = matches[i];
        if (match < firstRecent) break;
        if (countedFor[match] !== currentTitle) {
          countedFor[match] = currentTitle;
          overlaps[match] = 1;
        } else if (++overlaps[match] === 6) {
          // With both titles at least eight bigrams long, either similarity threshold needs six shared bigrams.
          candidates.push(match);
        }
      }
      matches.push(index);
      postings.set(gram, matches);
    }
    for (const match of candidates) {
      if (comparableTitles(title, titles[match], overlaps[match])) join(index, match);
    }
  }

  const preferred = new Map();
  const sourcesByGroup = countSources ? new Map() : null;
  for (const [index, row] of rows.entries()) {
    const key = root(index);
    const other = preferred.get(key);
    if (sourcesByGroup && other && row.sourceId !== other.sourceId) {
      const sources = sourcesByGroup.get(key);
      if (sources) sources.add(row.sourceId);
      else sourcesByGroup.set(key, new Set([other.sourceId, row.sourceId]));
    }
    if (!other || betterRepresentative(row, other) > 0) preferred.set(key, row);
  }

  // Independent, equally rated freebie reports can identify a perk in a cluster led by an info post.
  const freeReports = new Map();
  for (const [index, row] of rows.entries()) {
    if (row.section !== 'free') continue;
    const key = root(index);
    const representative = preferred.get(key);
    if ((representative.section !== 'dev' && representative.section !== 'news')
      || newsQuality(row) !== newsQuality(representative)) continue;
    let reports = freeReports.get(key);
    if (!reports) {
      reports = { sources: new Set(), item: row };
      freeReports.set(key, reports);
    }
    reports.sources.add(row.sourceId);
    if (betterRepresentative(row, reports.item) > 0) reports.item = row;
  }
  for (const [key, reports] of freeReports) {
    if (reports.sources.size >= 2) preferred.set(key, reports.item);
  }

  const result = sourcesByGroup
    ? Array.from(preferred, ([key, item]) => ({ ...item, sourceCount: sourcesByGroup.get(key)?.size ?? 1 }))
    : Array.from(preferred.values());
  return result.sort(newestNewsFirst);
}
