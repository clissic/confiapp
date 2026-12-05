const CLOUDFLARE_CHALLENGES = 'https://challenges.cloudflare.com';
const GOOGLE_FONTS_STYLES = 'https://fonts.googleapis.com';
const GOOGLE_FONTS_FILES = 'https://fonts.gstatic.com';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const EXCHANGE_RATES = 'https://open.er-api.com';

export function parseOrigin(value) {
  try {
    const { origin } = new URL(String(value ?? '').trim());
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

export function toWebSocketOrigin(origin) {
  if (origin?.startsWith('https://')) return `wss://${origin.slice('https://'.length)}`;
  if (origin?.startsWith('http://')) return `ws://${origin.slice('http://'.length)}`;
  return null;
}

export function parseSentryDsn(value) {
  try {
    const dsn = new URL(String(value ?? '').trim());
    const projectId = dsn.pathname.split('/').filter(Boolean).pop();
    if (!dsn.username || !projectId) return null;
    return { origin: dsn.origin, publicKey: dsn.username, projectId };
  } catch {
    return null;
  }
}

export function buildReportUri(sentryDsn) {
  if (!sentryDsn) return null;
  const { origin, projectId, publicKey } = sentryDsn;
  return `${origin}/api/${projectId}/security/?sentry_key=${publicKey}`;
}

function compact(values) {
  return [...new Set(values.filter(Boolean))];
}

function directive(name, values) {
  return [name, ...values].join(' ');
}

export function readCspConfig(env) {
  const sentryDsn = parseSentryDsn(env.VITE_SENTRY_DSN);
  const apiOrigin = parseOrigin(env.VITE_API_URL);
  return {
    enforce: env.CSP_MODE === 'enforce',
    apiOrigin,
    storageOrigin: parseOrigin(env.CSP_STORAGE_ORIGIN),
    sentryOrigin: sentryDsn?.origin ?? null,
    reportUri: env.CSP_REPORT === 'false' ? null : buildReportUri(sentryDsn),
  };
}

export function buildDirectives(config) {
  const { apiOrigin, storageOrigin, sentryOrigin, reportUri, enforce } = config;
  const connectSources = compact([
    "'self'",
    apiOrigin,
    toWebSocketOrigin(apiOrigin),
    storageOrigin,
    sentryOrigin,
    NOMINATIM,
    EXCHANGE_RATES,
    CLOUDFLARE_CHALLENGES,
  ]);
  const directives = [
    directive('default-src', ["'self'"]),
    directive('script-src', ["'self'", CLOUDFLARE_CHALLENGES]),
    directive('style-src', ["'self'", "'unsafe-inline'", GOOGLE_FONTS_STYLES]),
    directive('img-src', ["'self'", 'data:', 'blob:', 'https:']),
    directive('font-src', ["'self'", 'data:', GOOGLE_FONTS_FILES]),
    directive('connect-src', connectSources),
    directive('frame-src', compact([CLOUDFLARE_CHALLENGES, storageOrigin])),
    directive('worker-src', ["'self'", 'blob:']),
    directive('object-src', [storageOrigin ?? "'none'"]),
    directive('base-uri', ["'self'"]),
    directive('form-action', ["'self'"]),
    directive('frame-ancestors', ["'none'"]),
  ];
  if (enforce) directives.push('upgrade-insecure-requests');
  if (reportUri) directives.push(directive('report-uri', [reportUri]));
  return directives;
}

export function buildContentSecurityPolicy(config) {
  const headerName = config.enforce
    ? 'Content-Security-Policy'
    : 'Content-Security-Policy-Report-Only';
  return { headerName, headerValue: buildDirectives(config).join('; ') };
}

export function createContentSecurityPolicy(env) {
  return buildContentSecurityPolicy(readCspConfig(env));
}
