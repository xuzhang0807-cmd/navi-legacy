import { createHmac, hkdfSync } from 'node:crypto';
import { HttpError } from '../http/errors.js';
import { createBlogOAuth, blogFailure, loginErrorLocation } from './blog-oauth.js';
import { equalSecret, opaqueId, sha256 } from './crypto.js';

const regularLifetime = 12 * 60 * 60;
const extendedLifetime = 30 * 24 * 60 * 60;
export const recheckInterval = 5 * 60 * 1000;
const loginWindow = 15 * 60 * 1000;
const maxFailures = 5;
const sessionHash = cookie => /^[A-Za-z0-9_-]{43}$/.test(cookie || '') ? sha256(cookie).toString('hex') : null;

export const guestViewer = Object.freeze({ role: 'guest', user: null });
const unavailableViewer = Object.freeze({ ...guestViewer, blogUnavailable: true });

function passwordSessionFingerprint(config) {
  const key = hkdfSync('sha256', config.authSecret, '', 'navi:password-session:v1', 32);
  const credentials = JSON.stringify([config.username, config.password]);
  return createHmac('sha256', key).update(credentials).digest('hex');
}

function oauthKey(oauth) {
  return `${oauth.issuer}\0${oauth.internalOrigin}\0${oauth.clientId}\0${oauth.clientSecret}\0${oauth.resource}\0${oauth.redirectUri}`;
}

export function requireMember(viewer, write) {
  if (viewer.role === 'viewer' || viewer.role === 'admin') return;
  if (write && viewer.blogUnavailable) throw new HttpError(503, 'BLOG_UNAVAILABLE', '博客暂时无法验证会话');
  throw new HttpError(401, 'UNAUTHENTICATED', '请先登录');
}

export function requireOwner(viewer, write) {
  requireMember(viewer, write);
  if (viewer.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', '需要管理权限才能执行此操作');
}

export function createAuthService(config, store, now, request, pairing = null) {
  const passwordFingerprint = config.passwordLogin ? passwordSessionFingerprint(config) : null;
  const refreshes = new Map();
  const failures = new Map();
  let nextCleanup = 0;
  let cachedOAuthKey = null;
  let cachedBlog = null;

  function signedInViewer(role, name, method, blogRole = null, subject = null) {
    return {
      role,
      user: { name, method },
      accountKey: JSON.stringify(method === 'blog' ? [method, config.blogIssuer, subject] : [method, name]),
      ...(blogRole ? { blogRole } : {}),
    };
  }

  function currentBlog() {
    const oauth = pairing ? pairing.oauthConfig() : config.oauth;
    if (!oauth) {
      cachedOAuthKey = null;
      cachedBlog = null;
      return null;
    }
    const key = oauthKey(oauth);
    if (key !== cachedOAuthKey) {
      cachedOAuthKey = key;
      cachedBlog = createBlogOAuth({ ...config, oauth }, now, request);
    }
    return cachedBlog;
  }

  function issue(method, name, duration, previousCookie, {
    role = 'admin',
    blogRole = null,
    subject = null,
    refreshToken = null,
    blogClient = null,
  } = {}) {
    const cookie = opaqueId();
    const hash = sessionHash(cookie);
    const time = now();
    store.replace({
      hash, method, name, role, blogRole, subject, expiresAt: time + duration * 1000,
      refreshToken: refreshToken === null ? null : blogClient.encrypt(refreshToken, hash),
      verifiedAt: method === 'blog' ? time : null,
      passwordFingerprint: method === 'password' ? passwordFingerprint : null,
    }, sessionHash(previousCookie), time);
    return { viewer: signedInViewer(role, name, method, blogRole, subject), cookie, duration };
  }

  async function recheck(session, activeBlog) {
    const hash = session.id_hash;
    let refreshToken;
    try {
      refreshToken = activeBlog.decrypt(session.refresh_token, hash);
    } catch {
      store.remove(hash);
      return guestViewer;
    }
    try {
      const tokens = await activeBlog.refresh(refreshToken);
      if (currentBlog() !== activeBlog) {
        await activeBlog.revoke(tokens.refresh_token);
        return guestViewer;
      }
      // Save the rotated token before looking up the identity. A transient identity
      // failure must not cause the next request to replay the previous refresh token.
      if (!store.rotate(hash, activeBlog.encrypt(tokens.refresh_token, hash), now())) {
        await activeBlog.revoke(tokens.refresh_token);
        return guestViewer;
      }
      const identity = await activeBlog.identity(tokens.access_token, { requireManage: session.role === 'admin' });
      if (currentBlog() !== activeBlog) {
        return guestViewer;
      }
      if (identity.subject !== session.subject) {
        store.remove(hash);
        return guestViewer;
      }
      return store.confirm(hash, identity.name, identity.role, identity.blogRole, now())
        ? signedInViewer(identity.role, identity.name, 'blog', identity.blogRole, identity.subject)
        : guestViewer;
    } catch (error) {
      const failure = blogFailure(error);
      if (!failure) throw error;
      if (failure === 'TOKEN_REJECTED' || failure === 'MISSING_PERMISSION') {
        store.remove(hash);
        return guestViewer;
      }
      return store.find(hash, now()) ? unavailableViewer : guestViewer;
    }
  }

  return {
    describe(viewer) {
      const activeBlog = currentBlog();
      return {
        authenticated: viewer.role === 'admin' || viewer.role === 'viewer',
        role: viewer.role,
        user: viewer.user,
        loginMethods: { blog: Boolean(activeBlog), password: config.passwordLogin },
        ...(viewer.blogUnavailable ? { blogUnavailable: true } : {}),
        ...(viewer.blogRole ? { blogRole: viewer.blogRole } : {}),
        ...(activeBlog ? { blogLogoutUrl: activeBlog.logoutUrl } : {}),
      };
    },
    login(body, ip, previousCookie) {
      if (!config.passwordLogin) throw new HttpError(403, 'PASSWORD_LOGIN_DISABLED', '密码登录未启用');
      const time = now();
      if (time >= nextCleanup) {
        for (const [address, record] of failures) if (record.until <= time) failures.delete(address);
        nextCleanup = time + 60 * 1000;
      }
      const last = failures.get(ip);
      const record = last && last.until > time ? last : { count: 0, until: time + loginWindow };
      if (record.count >= maxFailures) {
        throw new HttpError(429, 'LOGIN_RATE_LIMITED', '登录尝试次数过多，请稍后再试',
          { 'Retry-After': String(Math.ceil((record.until - time) / 1000)) });
      }
      const { username, password, remember = false } = body ?? {};
      if (typeof username !== 'string' || !username || typeof password !== 'string' || !password || typeof remember !== 'boolean') {
        throw new HttpError(400, 'INVALID_INPUT', '请提供用户名、密码和有效的保持登录选项');
      }
      const validUsername = equalSecret(username, config.username);
      const validPassword = equalSecret(password, config.password);
      if (!validUsername || !validPassword) {
        record.count++;
        failures.set(ip, record);
        throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误');
      }
      failures.delete(ip);
      return issue('password', config.username, remember ? extendedLifetime : regularLifetime, previousCookie);
    },
    async viewer(cookie) {
      const hash = sessionHash(cookie);
      const time = now();
      const session = hash && store.find(hash, time);
      if (!session) return guestViewer;
      if (session.method === 'password') {
        if (passwordFingerprint === null || typeof session.password_fingerprint !== 'string'
          || !equalSecret(session.password_fingerprint, passwordFingerprint)) {
          store.remove(hash);
          return guestViewer;
        }
        return signedInViewer('admin', config.username, 'password');
      }
      const activeBlog = currentBlog();
      if (!activeBlog) return guestViewer;
      if (time - session.verified_at < recheckInterval) {
        return signedInViewer(session.role, session.user_name, 'blog', session.blog_role, session.subject);
      }
      let pending = refreshes.get(hash);
      if (!pending) {
        pending = recheck(session, activeBlog).finally(() => refreshes.delete(hash));
        refreshes.set(hash, pending);
      }
      return pending;
    },
    startBlog(returnTo, scope = 'use') {
      const activeBlog = currentBlog();
      if (!activeBlog) throw new HttpError(404, 'BLOG_LOGIN_DISABLED', '博客登录未配置');
      if (scope !== 'use' && scope !== 'manage') throw new HttpError(400, 'INVALID_INPUT', '无效的授权范围参数');
      return activeBlog.start(returnTo, scope);
    },
    async finishBlog(flow, previousCookie) {
      const activeBlog = currentBlog();
      if (!activeBlog) return { location: '/?loginError=LOGIN_FAILED' };
      const verified = activeBlog.stateFrom(flow.cookie, flow.state);
      let result;
      try {
        result = await activeBlog.callback(verified, flow);
        if (currentBlog() !== activeBlog) {
          await activeBlog.revoke(result.refreshToken);
          return { location: loginErrorLocation(verified?.returnTo, config.publicOrigin, 'LOGIN_FAILED', verified?.requestedScope) };
        }
        return {
          ...issue('blog', result.name, extendedLifetime, previousCookie, {
            role: result.role,
            blogRole: result.blogRole,
            subject: result.subject,
            refreshToken: result.refreshToken,
            blogClient: activeBlog,
          }),
          location: result.returnTo,
        };
      } catch (error) {
        if (result) await activeBlog.revoke(result.refreshToken);
        const failure = blogFailure(error);
        if (!failure) console.error('Navi blog login failed.', error.code || error.name);
        const code = !failure || failure === 'TOKEN_REJECTED' ? 'LOGIN_FAILED' : failure;
        return { location: loginErrorLocation(verified?.returnTo, config.publicOrigin, code, verified?.requestedScope) };
      }
    },
    async logout(cookie) {
      const hash = sessionHash(cookie);
      const session = hash && store.remove(hash);
      const activeBlog = currentBlog();
      if (session?.method !== 'blog' || !activeBlog) return;
      try {
        await activeBlog.revoke(activeBlog.decrypt(session.refresh_token, hash));
      } catch {
        // Auth configuration may have changed since the session was created.
      }
    },
  };
}
