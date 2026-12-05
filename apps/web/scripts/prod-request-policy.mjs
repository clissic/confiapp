import path from 'node:path';
import { existsSync, statSync } from 'node:fs';

const PROBE_EXTENSIONS = new Set([
  '.php',
  '.asp',
  '.aspx',
  '.jsp',
  '.cgi',
  '.env',
  '.ini',
  '.sql',
  '.bak',
  '.yml',
  '.yaml',
  '.config',
  '.log',
]);

const PROBE_PREFIXES = ['/wp-admin', '/wp-login.php', '/phpmyadmin'];

function decodePathname(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function normalizeRequestPath(url) {
  const raw = url ?? '/';
  let pathname = '/';
  try {
    pathname = new URL(raw, 'http://localhost').pathname;
  } catch {
    const queryIndex = raw.indexOf('?');
    pathname = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  }

  const decoded = decodePathname(pathname);
  const parts = [];
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `/${parts.join('/')}`;
}

export function isHealthPath(pathname) {
  return pathname === '/health';
}

export function isWellKnownPath(pathname) {
  return pathname === '/.well-known' || pathname.startsWith('/.well-known/');
}

export function isAssetPath(pathname) {
  return pathname === '/assets' || pathname.startsWith('/assets/');
}

export function getFileExtension(pathname) {
  const base = pathname.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot).toLowerCase();
}

export function hasFileExtension(pathname) {
  return getFileExtension(pathname) !== '';
}

function hasHiddenSegment(pathname) {
  if (isWellKnownPath(pathname)) return false;
  return pathname.split('/').some((segment) => segment.startsWith('.'));
}

export function isProbePath(pathname) {
  if (hasHiddenSegment(pathname)) return true;
  if (PROBE_EXTENSIONS.has(getFileExtension(pathname))) return true;
  const normalized = pathname.toLowerCase();
  return PROBE_PREFIXES.some((prefix) => {
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  });
}

export function shouldFallbackToIndex(pathname) {
  if (isProbePath(pathname)) return false;
  if (isAssetPath(pathname)) return false;
  if (hasFileExtension(pathname)) return false;
  return true;
}


export function publicFileExists(distDir, pathname) {
  const relative = pathname.replace(/^\/+/, '');
  const resolved = path.resolve(distDir, relative);
  const root = path.resolve(distDir);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (resolved !== root && !resolved.startsWith(prefix)) return false;
  return existsSync(resolved) && statSync(resolved).isFile();
}

export function getClientIp(request) {
  const forwarded = request?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return String(forwarded[0]).split(',')[0].trim();
  }
  return request?.socket?.remoteAddress ?? 'unknown';
}

export function applySecurityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  response.removeHeader('X-Powered-By');
}

export function sendPlain(response, statusCode, body, extraHeaders = {}) {
  applySecurityHeaders(response);
  for (const [name, value] of Object.entries(extraHeaders)) {
    response.setHeader(name, value);
  }
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.end(body);
}

export function createRateLimiter({
  max = 300,
  windowMs = 60_000,
  now = () => Date.now(),
} = {}) {
  const hits = new Map();
  let lastPruneAt = 0;

  function prune(current) {
    if (current - lastPruneAt < windowMs && hits.size < 10_000) return;
    lastPruneAt = current;
    for (const [ip, entry] of hits) {
      if (current - entry.windowStart >= windowMs) {
        hits.delete(ip);
      }
    }
  }

  function isAllowed(ip) {
    const current = now();
    prune(current);
    const entry = hits.get(ip);
    if (!entry || current - entry.windowStart >= windowMs) {
      hits.set(ip, { windowStart: current, count: 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    entry.count += 1;
    if (entry.count > max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.windowStart + windowMs - current) / 1000),
        ),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function reset() {
    hits.clear();
    lastPruneAt = 0;
  }

  function size() {
    return hits.size;
  }

  return { isAllowed, reset, size };
}
