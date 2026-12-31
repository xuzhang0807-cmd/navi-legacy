import { request } from "@/shared/api/http";
import type {
  NewsFeedResponse,
  NewsListResponse,
  NewsRadarDirectory,
  NewsSectionKey,
  NewsSettings,
  NewsSettingsUpdate,
  NewsWatch,
} from "./types";

export const fetchNews = () => request<NewsFeedResponse>("GET", "/news");

export const fetchNewsList = (section: NewsSectionKey, before?: string | null, limit = 50) => {
  const params = new URLSearchParams({ section, limit: String(limit) });
  if (before) params.set("before", before);
  return request<NewsListResponse>("GET", `/news/list?${params.toString()}`);
};

export const fetchNewsRadar = () => request<NewsRadarDirectory>("GET", "/news/radar");

export const fetchNewsWatch = () => request<NewsWatch>("GET", "/news/watch");

export const saveNewsWatch = (watch: NewsWatch) => request<NewsWatch>("PUT", "/news/watch", watch);

export const fetchNewsSettings = () => request<NewsSettings>("GET", "/news/settings");

export const saveNewsSettings = (settings: NewsSettingsUpdate) =>
  request<NewsSettings>("PUT", "/news/settings", settings);
