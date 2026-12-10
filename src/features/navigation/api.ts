import { request } from "@/shared/api/http";
import type { GroupInput, NavGroup, NavSite, NavigationData, SiteInput } from "./types";

export const fetchNavigation = () => request<NavigationData>("GET", "/navigation");

export const createGroup = (input: GroupInput) => request<Omit<NavGroup, "sites">>("POST", "/groups", input);
export const updateGroup = (id: number, input: Partial<GroupInput>) => request<Omit<NavGroup, "sites">>("PATCH", `/groups/${id}`, input);
export const deleteGroup = (id: number) => request<void>("DELETE", `/groups/${id}`);
export const reorderGroups = (ids: number[]) => request<void>("PUT", "/groups/order", { ids });

export const createSite = (input: SiteInput) => request<NavSite>("POST", "/sites", input);
export const updateSite = (id: number, input: Partial<SiteInput>) => request<NavSite>("PATCH", `/sites/${id}`, input);
export const deleteSite = (id: number) => request<void>("DELETE", `/sites/${id}`);
export const reorderSites = (groupId: number, ids: number[]) => request<void>("PUT", `/groups/${groupId}/sites/order`, { ids });

export type NavigationBackup = {
  version: number;
  exportDate: string;
  groups: Omit<NavGroup, "sites">[];
  sites: NavSite[];
  favorites: number[];
};

export const exportNavigation = () => request<NavigationBackup>("GET", "/export");
export const importNavigation = (payload: unknown) => request<{ groups: number; sites: number }>("POST", "/import", payload);

const favoriteChanges = new EventTarget();
const navigationChanges = new EventTarget();

export function onFavoritesChanged(listener: () => void) {
  favoriteChanges.addEventListener("change", listener);
  return () => favoriteChanges.removeEventListener("change", listener);
}

export function onNavigationChanged(listener: () => void) {
  navigationChanges.addEventListener("change", listener);
  return () => navigationChanges.removeEventListener("change", listener);
}

export function notifyNavigationChanged() {
  navigationChanges.dispatchEvent(new Event("change"));
}

export async function setFavorite(siteId: number, favorite: boolean) {
  await request<void>(favorite ? "PUT" : "DELETE", `/favorites/${siteId}`);
  favoriteChanges.dispatchEvent(new Event("change"));
}
