import { describe, expect, it } from 'vitest';

import {
  buildReportUri,
  createContentSecurityPolicy,
  parseOrigin,
  parseSentryDsn,
  toWebSocketOrigin,
} from './content-security-policy.mjs';

const DSN = 'https://publickey@o42.ingest.us.sentry.io/777';

const baseEnv = {
  VITE_API_URL: 'https://api.example.com/v1',
  VITE_SENTRY_DSN: DSN,
  CSP_STORAGE_ORIGIN: 'https://t3.storageapi.dev/some-bucket',
};

function directiveOf(policy: { headerValue: string }, name: string): string[] {
  const found = policy.headerValue.split('; ').find((item) => item.startsWith(`${name} `));
  return found ? found.split(' ').slice(1) : [];
}

describe('parseOrigin', () => {
  it('devuelve solo el origen de una URL válida', () => {
    expect(parseOrigin('https://api.example.com/v1?x=1')).toBe('https://api.example.com');
    expect(parseOrigin(' http://localhost:3000 ')).toBe('http://localhost:3000');
  });

  it('devuelve null con valores vacíos o inválidos', () => {
    expect(parseOrigin(undefined)).toBeNull();
    expect(parseOrigin('')).toBeNull();
    expect(parseOrigin('same-origin')).toBeNull();
    expect(parseOrigin('data:text/plain,hola')).toBeNull();
  });
});

describe('toWebSocketOrigin', () => {
  it('convierte https en wss y http en ws', () => {
    expect(toWebSocketOrigin('https://api.example.com')).toBe('wss://api.example.com');
    expect(toWebSocketOrigin('http://localhost:3000')).toBe('ws://localhost:3000');
    expect(toWebSocketOrigin(null)).toBeNull();
  });
});

describe('parseSentryDsn', () => {
  it('extrae origen, clave pública y proyecto', () => {
    expect(parseSentryDsn(DSN)).toEqual({
      origin: 'https://o42.ingest.us.sentry.io',
      publicKey: 'publickey',
      projectId: '777',
    });
  });

  it('devuelve null si el DSN es inválido o incompleto', () => {
    expect(parseSentryDsn(undefined)).toBeNull();
    expect(parseSentryDsn('no-es-una-url')).toBeNull();
    expect(parseSentryDsn('https://o42.ingest.sentry.io/777')).toBeNull();
    expect(parseSentryDsn('https://key@o42.ingest.sentry.io')).toBeNull();
  });
});

describe('buildReportUri', () => {
  it('arma la URL de reportes de seguridad de Sentry', () => {
    expect(buildReportUri(parseSentryDsn(DSN))).toBe(
      'https://o42.ingest.us.sentry.io/api/777/security/?sentry_key=publickey',
    );
    expect(buildReportUri(null)).toBeNull();
  });
});

describe('createContentSecurityPolicy', () => {
  it('usa report-only por defecto', () => {
    const policy = createContentSecurityPolicy(baseEnv);
    expect(policy.headerName).toBe('Content-Security-Policy-Report-Only');
  });

  it('usa el header real con CSP_MODE=enforce', () => {
    const policy = createContentSecurityPolicy({ ...baseEnv, CSP_MODE: 'enforce' });
    expect(policy.headerName).toBe('Content-Security-Policy');
  });

  it('cualquier otro valor de CSP_MODE sigue en report-only', () => {
    const policy = createContentSecurityPolicy({ ...baseEnv, CSP_MODE: 'on' });
    expect(policy.headerName).toBe('Content-Security-Policy-Report-Only');
  });

  it('toma la API, el bucket y Sentry del entorno', () => {
    const policy = createContentSecurityPolicy(baseEnv);
    const connect = directiveOf(policy, 'connect-src');
    expect(connect).toContain('https://api.example.com');
    expect(connect).toContain('wss://api.example.com');
    expect(connect).toContain('https://t3.storageapi.dev');
    expect(connect).toContain('https://o42.ingest.us.sentry.io');
    expect(directiveOf(policy, 'object-src')).toEqual(['https://t3.storageapi.dev']);
    expect(directiveOf(policy, 'frame-src')).toContain('https://t3.storageapi.dev');
  });

  it('sin variables solo permite el mismo origen y bloquea objetos', () => {
    const policy = createContentSecurityPolicy({});
    const connect = directiveOf(policy, 'connect-src');
    expect(connect).toContain("'self'");
    expect(connect.some((source) => source.includes('sentry'))).toBe(false);
    expect(connect.some((source) => source.startsWith('wss://'))).toBe(false);
    expect(directiveOf(policy, 'object-src')).toEqual(["'none'"]);
    expect(policy.headerValue).not.toContain('report-uri');
  });

  it('no permite eval ni inline en scripts y deja inline solo en estilos', () => {
    const policy = createContentSecurityPolicy({ ...baseEnv, CSP_MODE: 'enforce' });
    const scripts = directiveOf(policy, 'script-src');
    expect(scripts).toEqual(["'self'", 'https://challenges.cloudflare.com']);
    expect(policy.headerValue).not.toContain('unsafe-eval');
    expect(directiveOf(policy, 'style-src')).toContain("'unsafe-inline'");
    expect(directiveOf(policy, 'script-src')).not.toContain("'unsafe-inline'");
  });

  it('incluye las directivas de aislamiento', () => {
    const policy = createContentSecurityPolicy(baseEnv);
    expect(directiveOf(policy, 'default-src')).toEqual(["'self'"]);
    expect(directiveOf(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directiveOf(policy, 'form-action')).toEqual(["'self'"]);
    expect(directiveOf(policy, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directiveOf(createContentSecurityPolicy({}), 'frame-src')).toEqual([
      'https://challenges.cloudflare.com',
    ]);
  });

  it('upgrade-insecure-requests solo va en modo enforce', () => {
    const reportOnly = createContentSecurityPolicy(baseEnv);
    const enforced = createContentSecurityPolicy({ ...baseEnv, CSP_MODE: 'enforce' });
    expect(reportOnly.headerValue).not.toContain('upgrade-insecure-requests');
    expect(enforced.headerValue).toContain('upgrade-insecure-requests');
  });

  it('manda los reportes a Sentry y se puede apagar con CSP_REPORT=false', () => {
    const withReports = createContentSecurityPolicy(baseEnv);
    const withoutReports = createContentSecurityPolicy({ ...baseEnv, CSP_REPORT: 'false' });
    expect(withReports.headerValue).toContain(
      'report-uri https://o42.ingest.us.sentry.io/api/777/security/?sentry_key=publickey',
    );
    expect(withoutReports.headerValue).not.toContain('report-uri');
  });
});
