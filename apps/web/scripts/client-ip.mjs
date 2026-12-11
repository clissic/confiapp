import net from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import { CLOUDFLARE_IPV4_RANGES, CLOUDFLARE_IPV6_RANGES } from './cloudflare-ip-ranges.mjs';

export const UNKNOWN_CLIENT_IP = 'unknown';
export const ORIGIN_SECRET_HEADER = 'x-cloudflare-origin-secret';
export const MINIMUM_ORIGIN_SECRET_LENGTH = 32;

const MAPPED_IPV4_PREFIX = '::ffff:';

export function normalizeIpAddress(value) {
  if (typeof value !== 'string') return null;
  const candidate = value.trim().toLowerCase();
  if (candidate.startsWith(MAPPED_IPV4_PREFIX)) {
    const mappedAddress = candidate.slice(MAPPED_IPV4_PREFIX.length);
    if (net.isIPv4(mappedAddress)) return mappedAddress;
  }
  if (net.isIP(candidate) === 0) return null;
  return candidate;
}

export function createCloudflareRangeList(
  ipv4Ranges = CLOUDFLARE_IPV4_RANGES,
  ipv6Ranges = CLOUDFLARE_IPV6_RANGES,
) {
  const rangeList = new net.BlockList();
  for (const range of ipv4Ranges) {
    const [address, prefixLength] = range.split('/');
    rangeList.addSubnet(address, Number(prefixLength), 'ipv4');
  }
  for (const range of ipv6Ranges) {
    const [address, prefixLength] = range.split('/');
    rangeList.addSubnet(address, Number(prefixLength), 'ipv6');
  }
  return rangeList;
}

function isAddressInRangeList(rangeList, address) {
  if (net.isIPv4(address)) return rangeList.check(address, 'ipv4');
  if (net.isIPv6(address)) return rangeList.check(address, 'ipv6');
  return false;
}

function readHeader(request, name) {
  const value = request?.headers?.[name];
  if (Array.isArray(value)) return value.length > 0 ? String(value[0]) : null;
  if (typeof value === 'string') return value;
  return null;
}

function readFirstForwardedIp(request) {
  const forwardedFor = readHeader(request, 'x-forwarded-for');
  if (forwardedFor === null) return null;
  return normalizeIpAddress(forwardedFor.split(',')[0]);
}

export function readEdgeClientIp(request) {
  const realIp = normalizeIpAddress(readHeader(request, 'x-real-ip'));
  if (realIp !== null) return realIp;
  const forwardedIp = readFirstForwardedIp(request);
  if (forwardedIp !== null) return forwardedIp;
  const socketIp = normalizeIpAddress(request?.socket?.remoteAddress);
  if (socketIp !== null) return socketIp;
  return UNKNOWN_CLIENT_IP;
}

function hashSecret(value) {
  return createHash('sha256').update(value).digest();
}

function hasValidOriginSecret(request, expectedSecret) {
  const providedSecret = readHeader(request, ORIGIN_SECRET_HEADER);
  if (providedSecret === null) return false;
  return timingSafeEqual(hashSecret(providedSecret), hashSecret(expectedSecret));
}

export function createClientIpResolver({
  cloudflareRanges = createCloudflareRangeList(),
  originSecret = '',
} = {}) {
  const requiresOriginSecret = originSecret !== '';
  if (requiresOriginSecret && originSecret.length < MINIMUM_ORIGIN_SECRET_LENGTH) {
    throw new Error(
      `El secreto de origen de Cloudflare debe tener al menos ${MINIMUM_ORIGIN_SECRET_LENGTH} caracteres.`,
    );
  }

  function isCloudflareRequest(request, edgeClientIp) {
    if (requiresOriginSecret) return hasValidOriginSecret(request, originSecret);
    return isAddressInRangeList(cloudflareRanges, edgeClientIp);
  }

  return function getClientIp(request) {
    const edgeClientIp = readEdgeClientIp(request);
    if (!isCloudflareRequest(request, edgeClientIp)) return edgeClientIp;
    const cloudflareClientIp = normalizeIpAddress(readHeader(request, 'cf-connecting-ip'));
    if (cloudflareClientIp === null) return edgeClientIp;
    return cloudflareClientIp;
  };
}
