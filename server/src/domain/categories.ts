import { CATEGORIES, type Category } from '../db/schema.js';

/**
 * User-facing category metadata. `description` states what counts as "important" per category: the
 * per-source thresholds from D14. Keep it in sync with the source adapters (T11–T15).
 */
export const CATEGORY_INFO: Record<Category, { label: string; description: string }> = {
  news: {
    label: 'News',
    description: 'Breaking stories from the BBC News top-stories feed.',
  },
  markets: {
    label: 'Markets',
    description: 'A top-10 cryptocurrency moving 5% or more in 24 hours (CoinGecko).',
  },
  disasters: {
    label: 'Disasters',
    description: 'Earthquakes of magnitude 5.0+ (USGS) and orange/red disaster alerts (GDACS).',
  },
};

/** Display order = schema order. */
export const CATEGORY_LIST = CATEGORIES.map((category) => ({ category, ...CATEGORY_INFO[category] }));
