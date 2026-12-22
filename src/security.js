import {createHash} from 'node:crypto';
import {isIP} from 'node:net';

const csp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');
export const sessionCookie = 'twiggy_session';
const sessionPattern = /^[A-Za-z0-9_-]{43}$/;
const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const inspectorOrigins = ['http://localhost:6274','http://127.0.0.1:6274'];
const isVercel = () => process.env.VERCEL === '1';
export const secureDeployment = () => isVercel() || process.env.NODE_ENV === 'production';

export function applySecurityHeaders(req,res,next) {
  res.set({
    'Content-Security-Policy':csp,
    'X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY',
    'Referrer-Policy':'same-origin',
    'Permissions-Policy':'camera=(), microphone=(self), geolocation=()',
  });
  if (secureDeployment()) res.set('Strict-Transport-Security','max-age=31536000');
  next();
}
function originValue(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.origin : null;
  } catch { return null; }
}
function configuredOrigins(req,mcp) {
  const configured = [process.env.PUBLIC_BASE_URL,...[
    process.env.VERCEL_URL,process.env.VERCEL_BRANCH_URL,process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ].filter(Boolean).map(host=>'https://'+host)];
  // A local dev connection can establish only its own loopback origin. Never
  // trust general request-supplied Host or forwarded-proto in production.
  const host = req.get('host');
  if (!secureDeployment() && localHost.test(host ?? '')) configured.push('http://'+host);
  if (mcp) configured.push(...inspectorOrigins,...(process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(x=>x.trim()));
  return new Set(configured.map(originValue).filter(Boolean));
}
export function originPermitted(req,{mcp=false}={}) {
  if (!mcp) {
    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite && !['same-origin','none'].includes(fetchSite)) return false;
  }
  const origin = req.get('origin');
  // Native MCP/test clients do not normally set Origin. Browsers that send one
  // must match an exact configured origin; the opaque "null" origin is refused.
  return origin === undefined || configuredOrigins(req,mcp).has(origin);
}
export function cookieToken(req) {
  const values = (req.get('cookie') ?? '').split(';').map(part=>part.trim())
    .filter(part=>part.startsWith(sessionCookie+'='));
  if (values.length!==1) return '';
  const value = values[0].slice(sessionCookie.length+1);
  return sessionPattern.test(value) ? value : '';
}
export function requestToken(req,bearerOnly=false) {
  const authorization = req.get('authorization');
  if (authorization !== undefined) return /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1] || '';
  return bearerOnly ? '' : cookieToken(req);
}
export function requestIp(req) {
  const platformIp = isVercel() ? req.get('x-vercel-forwarded-for')?.trim() : null;
  return platformIp && isIP(platformIp) ? platformIp : req.socket.remoteAddress ?? 'unknown';
}
export const rateKey=(bucket,identity,windowStart)=>
  `${bucket}:${windowStart}:${createHash('sha256').update(identity).digest('hex')}`;
export function withinJsonLimits(value) {
  const stack = [[value,0]];
  let nodes = 0;
  while (stack.length) {
    const [item,depth] = stack.pop();
    if (++nodes>2_048 || depth>14) return false;
    if (item && typeof item==='object') {
      const values=Object.values(item);
      if (values.length>2_048-nodes-stack.length) return false;
      for (const child of values) stack.push([child,depth+1]);
    }
  }
  return true;
}
