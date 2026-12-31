export type NewsSectionKey = "free" | "deal" | "open" | "dev" | "x" | "news";

export type NewsFineColumnKey = `c-${string}`;

export type NewsColumnKey = NewsSectionKey | NewsFineColumnKey;

export type NewsArtKey = "coins" | "chip" | "dial" | "lock" | "copper" | "terminal" | "globe" | "ticket";

export type NewsCategoryOption = {
  key: string;
  label: string;
};

export type NewsItem = {
  id: number | string;
  section: NewsSectionKey;
  category?: string;
  title: string;
  note: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: string | null;
  firstSeenAt: string | null;
  dueAt: string | null;
  obtain: string | null;
  hasImage: boolean;
};

export type NewsRadarCategory = {
  key: string;
  label: string;
  count?: number;
  n?: number;
  url?: string | null;
};

export type NewsRadarGroup = {
  key?: string;
  label: string;
  categories?: NewsRadarCategory[];
  cats?: NewsRadarCategory[];
};

export type NewsRadarDirectory = {
  total?: number;
  updatedAt?: string | null;
  groups: NewsRadarGroup[];
};

export type NewsFeedResponse = {
  updatedAt: string | null;
  stale: boolean;
  nextSyncAt: string | null;
  radarUrl?: string | null;
  columns?: NewsColumnKey[];
  categories?: NewsCategoryOption[];
  focus: Array<number | string>;
  items: NewsItem[];
  radar?: NewsRadarDirectory | null;
};

export type NewsColumnsResponse = {
  columns: NewsColumnKey[];
};

export type NewsListResponse = {
  items: NewsItem[];
  next: string | null;
  total: number;
};

export type NewsWatch = {
  selected: string[];
  custom: string[];
};

export type NewsSourceOption = {
  id: string;
  name: string;
  enabled: boolean;
};

export type NewsSettings = {
  sources: NewsSourceOption[];
  minQuality: number;
  blockWords: string[];
  blockCategories: string[];
};

export type NewsSettingsUpdate = {
  enabledSources: string[];
  minQuality: number;
  blockWords: string[];
  blockCategories: string[];
};
