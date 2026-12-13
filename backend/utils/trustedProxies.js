// The servers that stand between a visitor and this app. On Render every request comes through Cloudflare and then
// Render's own network, and each of them adds an address to X-Forwarded-For. Express walks that list from the end and
// skips the addresses below, so req.ip (what the request limits count by) is the visitor's own address.
// Never use `trust proxy` = true instead: a visitor can send their own X-Forwarded-For, and that setting believes it.
// Cloudflare's addresses: https://www.cloudflare.com/ips (copied Dec 11, 2026; they rarely change). If one is missing,
// visitors behind it share one limit, nothing else breaks.
const CLOUDFLARE = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

// loopback, linklocal and uniquelocal are Express's names for this computer and private networks (Render's own network).
const TRUSTED_PROXIES = ['loopback', 'linklocal', 'uniquelocal', ...CLOUDFLARE];

module.exports = { TRUSTED_PROXIES };
