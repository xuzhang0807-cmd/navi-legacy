import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { HttpError } from './errors.js';

export const pagePaths = ['/', '/navigation', '/search', '/news'];

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

const newsHintCache = new Map();

async function newsPreloadHints(root, indexMtimeMs) {
  const cached = newsHintCache.get(root);
  if (cached && cached.mtimeMs === indexMtimeMs) return cached.tags;
  let tags = '';
  try {
    const entries = await readdir(resolve(root, 'assets'));
    const js = entries.find(name => /^NewsPage-[A-Za-z0-9_-]+\.js$/.test(name));
    const css = entries.find(name => /^NewsPage-[A-Za-z0-9_-]+\.css$/.test(name));
    const parts = [];
    if (js) parts.push(`<link rel="modulepreload" crossorigin href="/assets/${js}" />`);
    if (css) parts.push(`<link rel="stylesheet" crossorigin href="/assets/${css}" />`);
    tags = parts.join('');
  } catch {
    /* minimal test directories may not contain an assets folder */
  }
  newsHintCache.set(root, { mtimeMs: indexMtimeMs, tags });
  return tags;
}

function within(root, target) {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !path.startsWith(sep);
}

const notFound = () => new HttpError(404, 'NOT_FOUND', '静态资源不存在');

async function resolveFile(root, candidate) {
  try {
    const filename = await realpath(candidate);
    if (!within(root, filename)) throw new HttpError(403, 'FORBIDDEN_PATH', '禁止访问该路径');
    const info = await stat(filename);
    if (info.isFile()) return filename;
    if (info.isDirectory()) {
      const index = resolve(filename, 'index.html');
      const actual = await realpath(index);
      if (!within(root, actual)) throw new HttpError(403, 'FORBIDDEN_PATH', '禁止访问该路径');
      if ((await stat(actual)).isFile()) return actual;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
  return null;
}

export async function serveStatic(pathname, directory) {
  const root = await realpath(directory).catch(error => {
    if (error.code === 'ENOENT') throw notFound();
    throw error;
  });
  const candidate = resolve(root, `.${pathname}`);
  if (!within(root, candidate)) throw new HttpError(403, 'FORBIDDEN_PATH', '禁止访问该路径');
  let file = await resolveFile(root, candidate);
  let status = 200;
  let matchedPage = null;
  if (!file && !extname(pathname) && pathname !== '/assets' && !pathname.startsWith('/assets/')) {
    const page = pathname.replace(/\/+$/, '').toLowerCase() || '/';
    matchedPage = page;
    status = pagePaths.includes(page) ? 200 : 404;
    file = await resolveFile(root, resolve(root, 'index.html'));
  }
  if (!file) throw notFound();
  const extension = extname(file);
  const rel = relative(root, file);
  // 构建产物（assets/）与自托管字体（fonts/）均走一年不可变缓存；字体内容变了必须换文件名，避免旧缓存命中缺字版本
  const immutable = rel.startsWith(`assets${sep}`) || rel.startsWith(`fonts${sep}`);
  const maxAge = immutable ? '31536000, immutable' : '3600';
  let body = await readFile(file);
  if (matchedPage === '/news' && extension === '.html') {
    const info = await stat(file);
    const hints = await newsPreloadHints(root, info.mtimeMs);
    if (hints) {
      const html = body.toString('utf8');
      if (html.includes('</head>')) {
        body = Buffer.from(html.replace('</head>', `${hints}</head>`), 'utf8');
      }
    }
  }
  return new Response(body, {
    status,
    headers: {
      'Content-Type': types[extension] || 'application/octet-stream',
      'Cache-Control': extension === '.html' ? 'no-store' : `public, max-age=${maxAge}`,
    },
  });
}
