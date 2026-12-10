import { Navigate, useLocation } from "react-router";
import { legacyNavigationHash } from "@/features/navigation/view";
import { SearchPage } from "@/pages/search/SearchPage";

/** 首页是搜索页；旧首页的目录锚点（/#group-N、/#favorites）转到 /navigation 同一位置。 */
export function RootRoute() {
  const { search, hash } = useLocation();
  const legacy = legacyNavigationHash(hash);
  return legacy ? <Navigate to={{ pathname: "/navigation", search, hash: legacy }} replace /> : <SearchPage />;
}

/** 旧搜索入口保留参数和锚点，目录锚点直接落到目录页。 */
export function SearchRedirect() {
  const { search, hash } = useLocation();
  const pathname = legacyNavigationHash(hash) ? "/navigation" : "/";
  return <Navigate to={{ pathname, search, hash }} replace />;
}
