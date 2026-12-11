import { describe, expect, it } from 'vitest';

import { CLOUDFLARE_IPV4_RANGES, CLOUDFLARE_IPV6_RANGES } from './cloudflare-ip-ranges.mjs';
import {
  ORIGIN_SECRET_HEADER,
  UNKNOWN_CLIENT_IP,
  createClientIpResolver,
  createCloudflareRangeList,
  normalizeIpAddress,
  readEdgeClientIp,
} from './client-ip.mjs';

const CLOUDFLARE_IPV4_HOP = '162.158.10.20';
const CLOUDFLARE_IPV6_HOP = '2606:4700:10::6814:1234';
const VISITOR_IPV4 = '203.0.113.5';
const VISITOR_IPV6 = '2001:db8:abcd::1';
const FORGED_IPV4 = '198.51.100.99';
const DIRECT_VISITOR_IPV4 = '198.51.100.4';
const DIRECT_VISITOR_IPV6 = '2001:db8:1234::4';

function buildRequest(headers: Record<string, string | string[]> = {}, remoteAddress?: string) {
  return { headers, socket: { remoteAddress } };
}

describe('normalizeIpAddress', () => {
  it('acepta IPv4 e IPv6 válidas y descarta el resto', () => {
    expect(normalizeIpAddress(' 203.0.113.5 ')).toBe('203.0.113.5');
    expect(normalizeIpAddress('2001:DB8::1')).toBe('2001:db8::1');
    expect(normalizeIpAddress('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIpAddress('203.0.113.5, 198.51.100.1')).toBeNull();
    expect(normalizeIpAddress('not-an-ip')).toBeNull();
    expect(normalizeIpAddress('')).toBeNull();
    expect(normalizeIpAddress(undefined)).toBeNull();
  });
});

describe('rangos de Cloudflare', () => {
  const rangeList = createCloudflareRangeList();

  it('versiona los rangos IPv4 e IPv6 publicados', () => {
    expect(CLOUDFLARE_IPV4_RANGES).toHaveLength(15);
    expect(CLOUDFLARE_IPV6_RANGES).toHaveLength(7);
  });

  it('respeta los bordes de cada rango', () => {
    expect(rangeList.check('172.64.0.0', 'ipv4')).toBe(true);
    expect(rangeList.check('172.71.255.255', 'ipv4')).toBe(true);
    expect(rangeList.check('172.63.255.255', 'ipv4')).toBe(false);
    expect(rangeList.check('172.72.0.0', 'ipv4')).toBe(false);
    expect(rangeList.check('131.0.72.1', 'ipv4')).toBe(true);
    expect(rangeList.check('131.0.76.1', 'ipv4')).toBe(false);
    expect(rangeList.check('2606:4700::1', 'ipv6')).toBe(true);
    expect(rangeList.check('2a06:98c7::1', 'ipv6')).toBe(true);
    expect(rangeList.check('2a06:98c8::1', 'ipv6')).toBe(false);
  });
});

describe('readEdgeClientIp', () => {
  it('prefiere X-Real-IP, después X-Forwarded-For y al final el socket', () => {
    expect(
      readEdgeClientIp(
        buildRequest({ 'x-real-ip': VISITOR_IPV4, 'x-forwarded-for': FORGED_IPV4 }, '10.0.0.1'),
      ),
    ).toBe(VISITOR_IPV4);
    expect(
      readEdgeClientIp(
        buildRequest({ 'x-forwarded-for': ` ${VISITOR_IPV4}, 10.0.0.1 ` }, '10.0.0.1'),
      ),
    ).toBe(VISITOR_IPV4);
    expect(readEdgeClientIp(buildRequest({}, '127.0.0.1'))).toBe('127.0.0.1');
    expect(readEdgeClientIp(buildRequest({}, '::ffff:127.0.0.1'))).toBe('127.0.0.1');
    expect(readEdgeClientIp({ headers: {} })).toBe(UNKNOWN_CLIENT_IP);
  });

  it('ignora valores que no son direcciones IP', () => {
    expect(
      readEdgeClientIp(
        buildRequest({ 'x-real-ip': 'garbage', 'x-forwarded-for': 'garbage' }, '10.0.0.1'),
      ),
    ).toBe('10.0.0.1');
  });
});

describe('getClientIp con Cloudflare', () => {
  const getClientIp = createClientIpResolver();

  it('usa CF-Connecting-IP IPv4 cuando el salto previo es de Cloudflare', () => {
    const request = buildRequest({
      'x-real-ip': CLOUDFLARE_IPV4_HOP,
      'cf-connecting-ip': VISITOR_IPV4,
    });
    expect(getClientIp(request)).toBe(VISITOR_IPV4);
  });

  it('usa CF-Connecting-IP IPv6 cuando el salto previo es de Cloudflare', () => {
    const request = buildRequest({
      'x-real-ip': CLOUDFLARE_IPV4_HOP,
      'cf-connecting-ip': VISITOR_IPV6.toUpperCase(),
    });
    expect(getClientIp(request)).toBe(VISITOR_IPV6);
  });

  it('reconoce un salto previo de Cloudflare en IPv6', () => {
    const request = buildRequest({
      'x-real-ip': CLOUDFLARE_IPV6_HOP,
      'cf-connecting-ip': VISITOR_IPV4,
    });
    expect(getClientIp(request)).toBe(VISITOR_IPV4);
  });

  it('cae al salto previo si falta CF-Connecting-IP o es inválido', () => {
    expect(getClientIp(buildRequest({ 'x-real-ip': CLOUDFLARE_IPV4_HOP }))).toBe(
      CLOUDFLARE_IPV4_HOP,
    );
    expect(
      getClientIp(
        buildRequest({
          'x-real-ip': CLOUDFLARE_IPV4_HOP,
          'cf-connecting-ip': `${VISITOR_IPV4}, ${FORGED_IPV4}`,
        }),
      ),
    ).toBe(CLOUDFLARE_IPV4_HOP);
    expect(
      getClientIp(
        buildRequest({ 'x-real-ip': CLOUDFLARE_IPV4_HOP, 'cf-connecting-ip': 'garbage' }),
      ),
    ).toBe(CLOUDFLARE_IPV4_HOP);
  });

  it('usa el salto previo de Cloudflare cuando solo llega por el socket', () => {
    const request = buildRequest({ 'cf-connecting-ip': VISITOR_IPV4 }, CLOUDFLARE_IPV4_HOP);
    expect(getClientIp(request)).toBe(VISITOR_IPV4);
  });
});

describe('getClientIp sin Cloudflare', () => {
  const getClientIp = createClientIpResolver();

  it('usa la IP IPv4 que informa el borde', () => {
    expect(getClientIp(buildRequest({ 'x-real-ip': DIRECT_VISITOR_IPV4 }))).toBe(
      DIRECT_VISITOR_IPV4,
    );
  });

  it('usa la IP IPv6 que informa el borde', () => {
    expect(getClientIp(buildRequest({ 'x-real-ip': DIRECT_VISITOR_IPV6 }))).toBe(
      DIRECT_VISITOR_IPV6,
    );
  });

  it('usa X-Forwarded-For si no hay X-Real-IP', () => {
    expect(
      getClientIp(buildRequest({ 'x-forwarded-for': `${DIRECT_VISITOR_IPV4}, 10.0.0.1` })),
    ).toBe(DIRECT_VISITOR_IPV4);
  });

  it('devuelve unknown sin headers ni socket', () => {
    expect(getClientIp({ headers: {} })).toBe(UNKNOWN_CLIENT_IP);
  });
});

describe('getClientIp con CF-Connecting-IP falso por el dominio directo', () => {
  const getClientIp = createClientIpResolver();

  it('ignora el header falso cuando el borde informa una IP IPv4 que no es de Cloudflare', () => {
    const request = buildRequest({
      'x-real-ip': DIRECT_VISITOR_IPV4,
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(request)).toBe(DIRECT_VISITOR_IPV4);
  });

  it('ignora el header falso cuando el borde informa una IP IPv6 que no es de Cloudflare', () => {
    const request = buildRequest({
      'x-real-ip': DIRECT_VISITOR_IPV6,
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(request)).toBe(DIRECT_VISITOR_IPV6);
  });

  it('no deja esquivar el rate limit rotando CF-Connecting-IP', () => {
    const resolvedIps = new Set();
    for (let index = 1; index <= 50; index += 1) {
      const request = buildRequest({
        'x-real-ip': DIRECT_VISITOR_IPV4,
        'cf-connecting-ip': `192.0.2.${index}`,
      });
      resolvedIps.add(getClientIp(request));
    }
    expect(resolvedIps).toEqual(new Set([DIRECT_VISITOR_IPV4]));
  });

  it('ignora el header falso aunque venga con X-Forwarded-For falso', () => {
    const request = buildRequest({
      'x-real-ip': DIRECT_VISITOR_IPV4,
      'x-forwarded-for': FORGED_IPV4,
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(request)).toBe(DIRECT_VISITOR_IPV4);
  });

  it('ignora el header falso cuando solo hay socket que no es de Cloudflare', () => {
    const request = buildRequest({ 'cf-connecting-ip': FORGED_IPV4 }, DIRECT_VISITOR_IPV4);
    expect(getClientIp(request)).toBe(DIRECT_VISITOR_IPV4);
  });

  it('no confía en rangos de Cloudflare que no están publicados', () => {
    const request = buildRequest({
      'x-real-ip': '2a09:bac5:d336:db9::15e:63',
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(request)).toBe('2a09:bac5:d336:db9::15e:63');
  });
});

describe('getClientIp con secreto de origen', () => {
  const originSecret = 'a'.repeat(40);
  const getClientIp = createClientIpResolver({ originSecret });

  it('confía en CF-Connecting-IP solo con el secreto correcto', () => {
    const request = buildRequest({
      'x-real-ip': '0.0.0.0',
      'cf-connecting-ip': VISITOR_IPV4,
      [ORIGIN_SECRET_HEADER]: originSecret,
    });
    expect(getClientIp(request)).toBe(VISITOR_IPV4);
  });

  it('ignora CF-Connecting-IP con secreto incorrecto o ausente', () => {
    const wrongSecretRequest = buildRequest({
      'x-real-ip': DIRECT_VISITOR_IPV4,
      'cf-connecting-ip': FORGED_IPV4,
      [ORIGIN_SECRET_HEADER]: 'b'.repeat(40),
    });
    const missingSecretRequest = buildRequest({
      'x-real-ip': DIRECT_VISITOR_IPV4,
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(wrongSecretRequest)).toBe(DIRECT_VISITOR_IPV4);
    expect(getClientIp(missingSecretRequest)).toBe(DIRECT_VISITOR_IPV4);
  });

  it('exige el secreto aunque el salto previo esté en rangos de Cloudflare', () => {
    const request = buildRequest({
      'x-real-ip': CLOUDFLARE_IPV4_HOP,
      'cf-connecting-ip': FORGED_IPV4,
    });
    expect(getClientIp(request)).toBe(CLOUDFLARE_IPV4_HOP);
  });

  it('rechaza un secreto débil al crear el resolver', () => {
    expect(() => createClientIpResolver({ originSecret: 'short' })).toThrow();
  });
});
