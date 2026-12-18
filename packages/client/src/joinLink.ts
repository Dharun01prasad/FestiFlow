/**
 * Join links and API endpoint safety for the native guest app.
 *
 * A venue QR encodes the web join URL, e.g. http://192.168.1.20:5173/join/winter-market-2026?stall=cocoa.
 * The app derives the API base URL from the link's origin (the web dev server proxies /api).
 * Guest data must never cross a public tunnel, so plain-HTTP endpoints are accepted only on
 * private LAN ranges, the Android emulator host alias, or loopback. Public hosts require HTTPS.
 */
export interface JoinLink {
  baseUrl: string;
  eventId: string;
  stallId: string | null;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Minimal absolute-URL parser. React Native's URL polyfill lacks several getters, so no URL class here. */
interface ParsedUrl { protocol: string; userinfo: string | null; hostname: string; port: string | null; pathname: string; query: string }
const URL_RE = /^(https?|[a-z][a-z0-9+.-]*):\/\/(?:([^@/?#]*)@)?(\[[^\]]+\]|[^/:?#]*)(?::(\d{1,5}))?([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i;
function parseUrl(raw: string): ParsedUrl | null {
  const m = URL_RE.exec(raw.trim());
  if (!m || !m[3]) return null;
  return { protocol: m[1]!.toLowerCase(), userinfo: m[2] ?? null, hostname: m[3].toLowerCase(), port: m[4] ?? null, pathname: m[5] || '/', query: m[6] ?? '' };
}
function queryParam(query: string, name: string): string | null {
  for (const part of query.split('&')) {
    const i = part.indexOf('=');
    const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, ' '));
    if (k === name) return decodeURIComponent((i < 0 ? '' : part.slice(i + 1)).replace(/\+/g, ' '));
  }
  return null;
}
const origin = (u: ParsedUrl) => `${u.protocol}://${u.hostname}${u.port ? `:${u.port}` : ''}`;

export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '10.0.2.2' || h === '10.0.3.2') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Known public tunnel domains are refused even over HTTPS: guest data stays on the venue network. */
const TUNNEL_SUFFIXES = ['ngrok.io', 'ngrok-free.app', 'ngrok.app', 'trycloudflare.com', 'loca.lt', 'localtunnel.me', 'serveo.net', 'exp.direct'];

export type EndpointCheck = { ok: true; baseUrl: string } | { ok: false; reason: string };

export function checkEndpoint(raw: string): EndpointCheck {
  const u = parseUrl(raw);
  if (!u) return { ok: false, reason: 'Not a valid URL.' };
  if (u.protocol !== 'http' && u.protocol !== 'https') return { ok: false, reason: 'Use http:// or https://.' };
  if (u.userinfo !== null) return { ok: false, reason: 'Credentials in URLs are not allowed.' };
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (TUNNEL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return { ok: false, reason: 'Public tunnels are not allowed for guest data. Use the venue Wi-Fi address.' };
  if (u.protocol === 'http' && !isPrivateHost(host)) return { ok: false, reason: 'Plain HTTP is only allowed on a private network address (e.g. 192.168.x.x or the emulator 10.0.2.2).' };
  return { ok: true, baseUrl: origin(u) };
}

/** Parse a scanned or typed join link. Returns null for anything that is not a FestiFlow join link. */
export function parseJoinLink(raw: string): (JoinLink & { endpoint: EndpointCheck }) | null {
  const u = parseUrl(raw);
  if (!u) return null;
  const m = /^\/join\/([^/]+)\/?$/.exec(u.pathname);
  if (!m || !ID.test(decodeURIComponent(m[1]!))) return null;
  const stall = queryParam(u.query, 'stall');
  const endpoint = checkEndpoint(origin(u));
  return {
    baseUrl: endpoint.ok ? endpoint.baseUrl : origin(u),
    eventId: decodeURIComponent(m[1]!),
    stallId: stall && ID.test(stall) ? stall : null,
    endpoint,
  };
}
