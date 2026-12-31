import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';

export const DEFAULT_BLOG_ISSUER = 'https://zxublog.com';
const developmentOrigin = 'http://localhost:5173';
const defaultProxies = '127.0.0.1/32,::1/128';
const authSecretFilename = '.auth-secret';

function booleanSetting(env, key, fallback) {
  const value = env[key];
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${key} must be true or false.`);
}

function originSetting(value, key, httpsOnly = false) {
  const message = `${key} must be an ${httpsOnly ? 'HTTPS' : 'HTTP or HTTPS'} origin without a trailing slash.`;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  if (url.origin !== value || !['http:', 'https:'].includes(url.protocol) || (httpsOnly && url.protocol !== 'https:')) {
    throw new Error(message);
  }
  return url.origin;
}

function optionalRadarUrl(value, key) {
  const setting = value?.trim();
  if (!setting) return null;
  const url = URL.canParse(setting) ? new URL(setting) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${key} must be an HTTP or HTTPS URL without credentials.`);
  }
  if (key === 'NEWS_RADAR_URL' && (url.search || url.hash)) {
    throw new Error(`${key} must not contain a query or fragment.`);
  }
  return setting;
}

function proxyEntries(value) {
  return value.split(',').map(entry => {
    const [address, prefix, ...rest] = entry.trim().split('/');
    const version = isIP(address);
    const validPrefix = prefix === undefined || (version === 6
      ? prefix === '128'
      : /^\d+$/.test(prefix) && Number(prefix) <= 32);
    if (!version || rest.length || !validPrefix) {
      throw new Error('TRUSTED_PROXY_CIDRS must contain IP addresses, IPv4 CIDRs or IPv6 /128 entries.');
    }
    return { address, prefix: prefix === undefined ? (version === 6 ? 128 : 32) : Number(prefix) };
  });
}

function oauthSettings(env, production, publicOrigin, blogIssuer, blogInternalOrigin) {
  const clientId = env.BLOG_OAUTH_CLIENT_ID || '';
  const clientSecret = env.BLOG_OAUTH_CLIENT_SECRET || '';
  if (!clientId && !clientSecret) return null;
  if (!clientId.trim() || !clientSecret.trim()) {
    if (!production) return null;
    throw new Error('Blog login requires BLOG_OAUTH_CLIENT_ID and BLOG_OAUTH_CLIENT_SECRET together.');
  }
  return {
    issuer: blogIssuer,
    internalOrigin: blogInternalOrigin,
    clientId,
    clientSecret,
    resource: `${blogIssuer}/api/identity`,
    redirectUri: `${publicOrigin}/api/v1/auth/blog/callback`,
  };
}

export function assertDistinctSecrets(config) {
  if (!config.production) return;
  const secrets = [
    config.authSecret,
    config.blogNavigationToken,
    config.oauth?.clientSecret || '',
  ].filter(Boolean);
  if (new Set(secrets).size !== secrets.length) {
    throw new Error('AUTH_SECRET, BLOG_NAVIGATION_TOKEN and BLOG_OAUTH_CLIENT_SECRET must be distinct.');
  }
}

function readSecretFile(secretPath) {
  const fd = openSync(secretPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) {
      throw new Error('Persisted AUTH_SECRET path must be a regular file.');
    }
    if (stats.size > 4096) {
      throw new Error('Persisted AUTH_SECRET file is unexpectedly large.');
    }
    const value = readFileSync(fd, 'utf8').trim();
    if (value.length < 32 || /\s/.test(value)) {
      throw new Error('Persisted AUTH_SECRET file is invalid (at least 32 non-whitespace characters required).');
    }
    return value;
  } finally {
    closeSync(fd);
  }
}

function loadOrCreateAuthSecret(databasePath) {
  const directory = dirname(databasePath);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const secretPath = join(directory, authSecretFilename);
  try {
    return readSecretFile(secretPath);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const generated = randomBytes(32).toString('hex');
  try {
    writeFileSync(secretPath, `${generated}\n`, { flag: 'wx', mode: 0o600 });
    chmodSync(secretPath, 0o600);
    return generated;
  } catch (error) {
    if (error?.code === 'EEXIST') return readSecretFile(secretPath);
    throw error;
  }
}

export function resolveAuthSecret(config, databasePath = config.databasePath) {
  let authSecret = config.authSecret;
  if (!authSecret && databasePath !== ':memory:') {
    authSecret = loadOrCreateAuthSecret(databasePath);
  }
  if ((config.production || config.oauth) && authSecret.trim().length < 32) {
    throw new Error('Production requires AUTH_SECRET (at least 32 characters) or a persistent DATABASE_PATH.');
  }
  const resolved = authSecret === config.authSecret ? config : { ...config, authSecret };
  assertDistinctSecrets(resolved);
  return resolved;
}

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const publicOrigin = originSetting(env.PUBLIC_ORIGIN || (production ? '' : developmentOrigin), 'PUBLIC_ORIGIN', production);
  const blogIssuer = originSetting(env.BLOG_OAUTH_ISSUER || DEFAULT_BLOG_ISSUER, 'BLOG_OAUTH_ISSUER', production);
  const blogInternalOrigin = env.BLOG_OAUTH_INTERNAL_URL
    ? originSetting(env.BLOG_OAUTH_INTERNAL_URL, 'BLOG_OAUTH_INTERNAL_URL')
    : blogIssuer;
  const authSecret = env.AUTH_SECRET || '';
  const blogNavigationToken = env.BLOG_NAVIGATION_TOKEN || '';
  const username = env.AUTH_USERNAME || '';
  const password = env.AUTH_PASSWORD?.trim() || '';
  const passwordLogin = booleanSetting(env, 'AUTH_PASSWORD_LOGIN', false);
  const trustProxy = booleanSetting(env, 'TRUST_PROXY', false);
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer from 0 to 65535.');
  if (production && blogNavigationToken !== '' && blogNavigationToken.trim().length < 32) {
    throw new Error('BLOG_NAVIGATION_TOKEN must be at least 32 characters.');
  }
  if (passwordLogin && (!username.trim() || !password)) {
    throw new Error('Password login requires AUTH_USERNAME and AUTH_PASSWORD.');
  }
  if (passwordLogin && /^\$2[aby]?\$/.test(password)) {
    throw new Error('AUTH_PASSWORD requires a password. Replace the legacy bcrypt hash or disable password login.');
  }
  const oauth = oauthSettings(env, production, publicOrigin, blogIssuer, blogInternalOrigin);
  if (authSecret !== '' && (production || oauth) && authSecret.trim().length < 32) {
    throw new Error('AUTH_SECRET must be at least 32 characters.');
  }
  const config = {
    production,
    publicOrigin,
    blogIssuer,
    blogInternalOrigin,
    additionalOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)
      .map(value => originSetting(value, 'ALLOWED_ORIGINS')),
    host: env.HOST || '127.0.0.1',
    port,
    databasePath: env.DATABASE_PATH || '.local-data/navi.sqlite',
    assetDirectory: env.ASSETS_DIRECTORY || 'frontend',
    newsRadarUrl: optionalRadarUrl(env.NEWS_RADAR_URL, 'NEWS_RADAR_URL'),
    newsRadarPublicUrl: optionalRadarUrl(env.NEWS_RADAR_PUBLIC_URL, 'NEWS_RADAR_PUBLIC_URL'),
    trustProxy,
    trustedProxies: trustProxy ? proxyEntries(env.TRUSTED_PROXY_CIDRS || defaultProxies) : [],
    authSecret,
    username,
    password,
    passwordLogin,
    blogNavigationToken,
    oauth,
  };
  assertDistinctSecrets(config);
  return config;
}
