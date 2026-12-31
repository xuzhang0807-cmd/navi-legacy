import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readConfig, resolveAuthSecret } from './config.js';
import { openDatabase } from './db/index.js';
import { createNavigationStore } from './db/navigation.js';
import { createNewsStore } from './db/news.js';
import { createPairingStore } from './db/pairing.js';
import { createSessionStore } from './db/sessions.js';
import { createSiteConfigStore } from './db/site-config.js';
import { HttpError } from './http/errors.js';
import { checkOrigin, requestTarget } from './http/request.js';
import { errorResponse, json, noContent, writeResponse } from './http/response.js';
import { serveStatic } from './http/static.js';
import { createBlogNavigationRoute } from './routes/integrations/blog.js';
import { createPairingRoute } from './routes/integrations/pairing.js';
import { createLegacyRoutes } from './routes/legacy/index.js';
import { createV1Routes } from './routes/v1/index.js';
import { createAuthService, guestViewer, recheckInterval } from './services/auth.js';
import { createNavigationService } from './services/navigation.js';
import { createRadarClient, createRadarOverview } from './services/news-radar.js';
import { createNewsSync } from './services/news-sync.js';
import { createNewsService } from './services/news.js';
import { createPairingService } from './services/pairing.js';
import { createSiteConfigService } from './services/site-config.js';

const integrationPath = '/api/integrations/blog/navigation';
const appManifestPath = '/.well-known/xublog-app.json';
const pairingPath = '/.well-known/xublog-pairing';
const wellKnownPath = '/.well-known';
const wellKnownPrefix = `${wellKnownPath}/`;
const readMethods = new Set(['GET', 'HEAD']);
const apiPath = path => path === '/api' || path.startsWith('/api/');

/** The caller closes the database after shutting down the HTTP server. */
export function createNaviServer(options = {}) {
  const initialConfig = readConfig(options.env);
  const databasePath = options.databasePath ?? initialConfig.databasePath;
  const config = resolveAuthSecret(initialConfig, databasePath);
  const database = openDatabase(databasePath, { legacyOwner: config.username });
  const appManifest = readFileSync(new URL('./xublog-app.json', import.meta.url), 'utf8');
  const appId = JSON.parse(appManifest).id;
  let navigation, pairing, auth, siteConfig, news, health;
  let newsSync = null, radar = null;
  try {
    const now = options.now ?? Date.now;
    const request = options.fetch ?? fetch;
    pairing = createPairingService(config, createPairingStore(database), {
      appId,
      now,
      request,
      recheckInterval,
      ...(options.pairingTimeoutMs !== undefined ? { redeemTimeoutMs: options.pairingTimeoutMs } : {}),
    });
    auth = createAuthService(config, createSessionStore(database), now, request, pairing);
    navigation = createNavigationService(createNavigationStore(database), now);
    siteConfig = createSiteConfigService(createSiteConfigStore(database), config);
    const newsStore = createNewsStore(database);
    if (config.newsRadarUrl) {
      const readRadar = createRadarClient(config.newsRadarUrl, request, options.newsTimeoutMs);
      newsSync = createNewsSync(newsStore, readRadar, now);
      radar = createRadarOverview(newsStore, readRadar, config.newsRadarPublicUrl, now);
    }
    news = createNewsService(newsStore, newsSync, radar, config.newsRadarPublicUrl, now);
    health = database.prepare('SELECT 1');
  } catch (error) {
    database.close();
    throw error;
  }
  const v1 = createV1Routes(config, auth, navigation, siteConfig, news);
  const legacy = createLegacyRoutes(auth, navigation);
  const blogNavigation = createBlogNavigationRoute(pairing, navigation);
  const pairingRoute = createPairingRoute(config, pairing);

  async function dispatch(context) {
    const { request, pathname } = context;
    if (pathname === '/healthz') {
      if (!readMethods.has(request.method)) {
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持读取', { Allow: 'GET, HEAD' });
      }
      health.get();
      return json({ ok: true });
    }
    if (apiPath(pathname)) {
      if (request.method === 'OPTIONS') return noContent();
      if (pathname === integrationPath) return blogNavigation(context);
      if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) return v1(context);
      return legacy(context);
    }
    if (pathname === appManifestPath) {
      if (!readMethods.has(request.method)) {
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持读取', { Allow: 'GET, HEAD' });
      }
      return new Response(appManifest, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (pathname === pairingPath) {
      return pairingRoute(context);
    }
    if (pathname === wellKnownPath || pathname.startsWith(wellKnownPrefix)) {
      throw new HttpError(404, 'NOT_FOUND', '静态资源不存在');
    }
    if (pathname.startsWith('/healthz/')) throw new HttpError(404, 'NOT_FOUND', '接口不存在');
    if (readMethods.has(request.method)) return serveStatic(pathname, options.assetDirectory ?? config.assetDirectory);
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', '不支持该请求方法');
  }

  const server = createServer(async (request, outgoing) => {
    let response, allowedOrigin;
    try {
      const target = requestTarget(request.url, config.publicOrigin);
      const origin = checkOrigin(request, config);
      allowedOrigin = origin.allowedOrigin;
      if (request.headers.origin && !allowedOrigin) {
        if (target.pathname === integrationPath) response = json({ error: 'Origin is not allowed' }, 403);
        else throw new HttpError(403, 'ORIGIN_FORBIDDEN', '请求来源不受信任');
      } else {
        response = await dispatch({ request, ...target, ...origin, viewer: guestViewer });
      }
    } catch (error) {
      response = errorResponse(error);
    }
    request.resume();
    await writeResponse(request, outgoing, response, allowedOrigin);
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.maxHeadersCount = 80;
  function stopNews() {
    newsSync?.stop();
    radar?.stop();
  }
  server.once('close', stopNews);
  return { server, database, host: config.host, port: config.port, newsSync, stopNews };
}
