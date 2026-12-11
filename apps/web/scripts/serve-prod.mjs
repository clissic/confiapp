import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import handler from 'serve-handler';
import {
  applySecurityHeaders,
  createRateLimiter,
  isHealthPath,
  isProbePath,
  normalizeRequestPath,
  sendPlain,
  publicFileExists,
  shouldFallbackToIndex,
} from './prod-request-policy.mjs';
import { createContentSecurityPolicy } from './content-security-policy.mjs';
import { createClientIpResolver } from './client-ip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT) || 3001;
const host = '0.0.0.0';
const contentSecurityPolicy = createContentSecurityPolicy(process.env);
const getClientIp = createClientIpResolver({
  originSecret: (process.env.WEB_CLOUDFLARE_ORIGIN_SECRET ?? '').trim(),
});
const rateLimiter = createRateLimiter({
  max: Number(process.env.WEB_RATE_LIMIT_MAX) || 300,
  windowMs: Number(process.env.WEB_RATE_LIMIT_WINDOW_MS) || 60_000,
});

if (!existsSync(path.join(dist, 'index.html'))) {
  console.error(
    `[web] No hay build en ${dist}. Corré "pnpm --filter @confiapp/web build" antes del start.`,
  );
  process.exit(1);
}

const server = http.createServer((request, response) => {
  applySecurityHeaders(response);
  response.setHeader(contentSecurityPolicy.headerName, contentSecurityPolicy.headerValue);
  const pathname = normalizeRequestPath(request.url);

  if (!isHealthPath(pathname)) {
    const decision = rateLimiter.isAllowed(getClientIp(request));
    if (!decision.allowed) {
      sendPlain(response, 429, 'Too Many Requests', {
        'Retry-After': String(decision.retryAfterSeconds),
      });
      return;
    }
  }

  if (isProbePath(pathname)) {
    sendPlain(response, 404, 'Not Found');
    return;
  }

  if (!shouldFallbackToIndex(pathname) && !publicFileExists(dist, pathname)) {
    sendPlain(response, 404, 'Not Found');
    return;
  }

  return handler(request, response, {
    public: dist,
    rewrites: shouldFallbackToIndex(pathname)
      ? [{ source: '**', destination: '/index.html' }]
      : [],
  });
});

server.listen(port, host, () => {
  console.log(`[web] listening on http://${host}:${port}`);
});
