import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createRateLimiter,
  getClientIp,
  getFileExtension,
  hasFileExtension,
  isAssetPath,
  isHealthPath,
  isProbePath,
  isWellKnownPath,
  normalizeRequestPath,
  publicFileExists,
  shouldFallbackToIndex,
} from './prod-request-policy.mjs';

describe('normalizeRequestPath', () => {
  it('saca query, decodifica y resuelve segmentos relativos', () => {
    expect(normalizeRequestPath('/transacciones/123?x=1')).toBe('/transacciones/123');
    expect(normalizeRequestPath('/%2eenv')).toBe('/.env');
    expect(normalizeRequestPath('/assets/../.env')).toBe('/.env');
    expect(normalizeRequestPath('/assets/./app.js')).toBe('/assets/app.js');
    expect(normalizeRequestPath('/foo/../../.git/config')).toBe('/.git/config');
    expect(normalizeRequestPath('/')).toBe('/');
    expect(normalizeRequestPath('/wp-admin/')).toBe('/wp-admin');
    expect(normalizeRequestPath(undefined)).toBe('/');
  });
});

describe('isProbePath', () => {
  it('marca archivos ocultos salvo .well-known', () => {
    expect(isProbePath('/.env')).toBe(true);
    expect(isProbePath('/.git/config')).toBe(true);
    expect(isProbePath('/foo/.env')).toBe(true);
    expect(isWellKnownPath('/.well-known')).toBe(true);
    expect(isWellKnownPath('/.well-known/security.txt')).toBe(true);
    expect(isProbePath('/.well-known')).toBe(false);
    expect(isProbePath('/.well-known/security.txt')).toBe(false);
  });

  it('marca extensiones de servidor y paneles típicos', () => {
    expect(isProbePath('/index.php')).toBe(true);
    expect(isProbePath('/login.ASP')).toBe(true);
    expect(isProbePath('/dump.sql')).toBe(true);
    expect(isProbePath('/backup.bak')).toBe(true);
    expect(isProbePath('/wp-admin')).toBe(true);
    expect(isProbePath('/wp-admin/setup')).toBe(true);
    expect(isProbePath('/WP-Admin')).toBe(true);
    expect(isProbePath('/phpmyadmin/index.php')).toBe(true);
    expect(isProbePath('/wp-login.php')).toBe(true);
    expect(isProbePath('/wp-adminfoo')).toBe(false);
    expect(isProbePath('/not-phpmyadmin')).toBe(false);
  });
});

describe('shouldFallbackToIndex', () => {
  it('deja el fallback solo para rutas de cliente sin extensión', () => {
    expect(shouldFallbackToIndex('/')).toBe(true);
    expect(shouldFallbackToIndex('/transacciones/123')).toBe(true);
    expect(shouldFallbackToIndex('/login')).toBe(true);
    expect(isAssetPath('/assets/app.js')).toBe(true);
    expect(shouldFallbackToIndex('/assets/no-existe.js')).toBe(false);
    expect(shouldFallbackToIndex('/assets')).toBe(false);
    expect(hasFileExtension('/favicon.ico')).toBe(true);
    expect(getFileExtension('/favicon.ico')).toBe('.ico');
    expect(shouldFallbackToIndex('/favicon.ico')).toBe(false);
    expect(shouldFallbackToIndex('/manifest.json')).toBe(false);
    expect(shouldFallbackToIndex('/.env')).toBe(false);
    expect(shouldFallbackToIndex('/index.php')).toBe(false);
  });
});

describe('getClientIp', () => {
  it('usa el primer valor de X-Forwarded-For', () => {
    expect(
      getClientIp({
        headers: { 'x-forwarded-for': ' 203.0.113.10, 10.0.0.1 ' },
        socket: { remoteAddress: '127.0.0.1' },
      }),
    ).toBe('203.0.113.10');
    expect(
      getClientIp({
        headers: {},
        socket: { remoteAddress: '127.0.0.1' },
      }),
    ).toBe('127.0.0.1');
    expect(getClientIp({ headers: {} })).toBe('unknown');
  });
});

describe('isHealthPath', () => {
  it('reconoce /health normalizado', () => {
    expect(isHealthPath('/health')).toBe(true);
    expect(isHealthPath('/healthz')).toBe(false);
    expect(isHealthPath('/')).toBe(false);
  });
});

describe('createRateLimiter', () => {
  it('permite hasta el máximo y después responde 429 con Retry-After', () => {
    const current = 1_000;
    const limiter = createRateLimiter({
      max: 3,
      windowMs: 60_000,
      now: () => current,
    });

    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(true);
    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(true);
    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(true);
    const blocked = limiter.isAllowed('1.1.1.1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
    expect(limiter.isAllowed('2.2.2.2').allowed).toBe(true);
  });

  it('reinicia la ventana y limpia contadores vencidos', () => {
    let current = 0;
    const limiter = createRateLimiter({
      max: 1,
      windowMs: 1_000,
      now: () => current,
    });

    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(true);
    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(false);
    expect(limiter.size()).toBe(1);

    current = 1_000;
    expect(limiter.isAllowed('2.2.2.2').allowed).toBe(true);
    expect(limiter.size()).toBe(1);
    expect(limiter.isAllowed('1.1.1.1').allowed).toBe(true);
  });
});

describe('publicFileExists', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('solo acepta archivos reales dentro de dist', () => {
    const distDir = mkdtempSync(path.join(tmpdir(), 'web-dist-'));
    dirs.push(distDir);
    mkdirSync(path.join(distDir, 'assets'));
    writeFileSync(path.join(distDir, 'assets', 'app.js'), 'ok');
    writeFileSync(path.join(distDir, 'index.html'), '<html></html>');

    expect(publicFileExists(distDir, '/assets/app.js')).toBe(true);
    expect(publicFileExists(distDir, '/index.html')).toBe(true);
    expect(publicFileExists(distDir, '/assets/no-existe.js')).toBe(false);
    expect(publicFileExists(distDir, '/assets')).toBe(false);
    expect(publicFileExists(distDir, '/etc/passwd')).toBe(false);
  });
});
