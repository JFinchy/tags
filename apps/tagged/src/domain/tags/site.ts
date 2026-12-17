/**
 * "Which site is this?" for domain tag suggestions (reset proposal §3.8, §7.9).
 *
 * `registrableDomain` is a cheap eTLD+1 approximation, NOT the Public Suffix List (which is large
 * and changes). It knows two kinds of suffix:
 *  - ICANN multi-part suffixes (`co.uk`, `com.au`, ...): a short hand-kept list of the common ones.
 *  - Shared-hosting suffixes where every subdomain is a different owner (`github.io`,
 *    `netlify.app`, `vercel.app`, ...): `foo.github.io` and `bar.github.io` are different sites.
 *
 * A host that is not in either list falls back to "the last two labels" (`docs.example.com` ->
 * `example.com`). That is wrong for a suffix we do not list (an unlisted `foo.co.xx` would merge
 * with `bar.co.xx`), which is why the list errs toward long. IP addresses, `localhost` and
 * single-label hosts have NO registrable domain: they only ever match their exact host.
 *
 * Both lists are deliberately small approximations, not the PSL. A host on an unlisted suffix is
 * merged with its neighbours, and the worst outcome is a tag suggested from a different site.
 * `*.amazonaws.com` is handled by a pattern (see `amazonAwsDomain`): every regional or service
 * host (`bucket.s3.us-west-2.amazonaws.com`, `x.execute-api.eu-west-1.amazonaws.com`) is its own site.
 */

const MULTI_PART_SUFFIXES = new Set([
  // United Kingdom
  'co.uk',
  'org.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'net.uk',
  'ac.uk',
  'gov.uk',
  'sch.uk',
  'nhs.uk',
  // Australia, New Zealand
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'id.au',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'ac.nz',
  // Asia
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'go.jp',
  'co.kr',
  'or.kr',
  'ac.kr',
  'go.kr',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.hk',
  'org.hk',
  'edu.hk',
  'com.tw',
  'org.tw',
  'edu.tw',
  'com.sg',
  'edu.sg',
  'gov.sg',
  'com.my',
  'co.id',
  'co.th',
  'co.in',
  'net.in',
  'org.in',
  'ac.in',
  'gov.in',
  'co.il',
  'org.il',
  'ac.il',
  // Americas, Africa, Middle East, Europe
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'com.mx',
  'com.ar',
  'com.co',
  'com.pe',
  'com.ve',
  'com.vn',
  'com.ph',
  'com.pk',
  'com.bd',
  'co.za',
  'org.za',
  'com.ng',
  'co.ke',
  'com.eg',
  'com.tr',
  'com.sa',
  'com.ua',
  'com.pl',
  'com.pt',
  'com.es',
  'com.gr',
  'co.at',
  'or.at',
]);

/** Hosts where each subdomain belongs to someone else, so the suffix itself is "public". */
const SHARED_HOSTING_SUFFIXES = new Set([
  'github.io',
  'githubusercontent.com',
  'gitlab.io',
  'bitbucket.io',
  'netlify.app',
  'vercel.app',
  'now.sh',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'appspot.com',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'deno.dev',
  'railway.app',
  'repl.co',
  'replit.dev',
  'glitch.me',
  'surge.sh',
  'ngrok.io',
  'ngrok-free.app',
  'amplifyapp.com',
  'cloudfront.net',
  'azurewebsites.net',
  'blogspot.com',
  'wordpress.com',
  'readthedocs.io',
  'notion.site',
  's3.amazonaws.com',
  'myshopify.com',
  'webflow.io',
  'framer.app',
  'carrd.co',
]);

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** The hostname without a trailing dot, lower-cased; undefined if `url` is not a parseable http(s) URL. */
export function hostOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    return host || undefined;
  } catch {
    return undefined;
  }
}

/** True for IP literals, `localhost`, and single-label hosts: hosts with no "site" above the host itself. */
export function isHostOnly(host: string): boolean {
  return host.includes(':') || IPV4.test(host) || host === 'localhost' || !host.includes('.');
}

// The service/region labels that sit between an AWS customer's label and `amazonaws.com`.
const AWS_PART =
  /^(?:s3|s3-[a-z0-9-]+|dualstack|execute-api|elb|elasticbeanstalk|compute|compute-1|[a-z]{2}(?:-[a-z]+)+-\d+)$/;

/** `owner.<service/region labels>.amazonaws.com`, or undefined when it is not of that shape. */
function amazonAwsDomain(labels: string[]): string | undefined {
  if (labels.length < 3 || labels.slice(-2).join('.') !== 'amazonaws.com') return undefined;
  let i = labels.length - 3;
  while (i >= 0 && AWS_PART.test(labels[i] as string)) i -= 1;
  // Nothing consumed: a plain `x.amazonaws.com`, left to the generic rule.
  if (i === labels.length - 3) return undefined;
  // Every label consumed: a service endpoint with no owner label (`s3.us-west-2.amazonaws.com`).
  // It is its own site; bare `s3.amazonaws.com` (one label consumed) has none.
  if (i < 0) return labels.length > 3 ? labels.join('.') : undefined;
  return labels.slice(i).join('.');
}

/** eTLD+1 approximation, or undefined when the host has none (see the module notes). */
export function registrableDomain(host: string): string | undefined {
  if (isHostOnly(host)) return undefined;
  const labels = host.split('.');
  if (labels.some((l) => l === '')) return undefined;
  const aws = amazonAwsDomain(labels);
  if (aws) return aws;
  // Longest matching suffix first: a shared-hosting suffix can itself be multi-part (s3.amazonaws.com).
  for (let take = Math.min(3, labels.length); take >= 1; take -= 1) {
    const suffix = labels.slice(-take).join('.');
    if (MULTI_PART_SUFFIXES.has(suffix) || SHARED_HOSTING_SUFFIXES.has(suffix)) {
      // `host` is the suffix itself (e.g. `github.io`): no owner label, so no registrable domain.
      return labels.length > take ? labels.slice(-(take + 1)).join('.') : undefined;
    }
  }
  return labels.length >= 2 ? labels.slice(-2).join('.') : undefined;
}

/**
 * The site of an http(s) URL: its registrable domain, or the host itself when it has none (an IP,
 * `localhost`). Undefined for any other kind of URL. This is the grouping behind "close tabs from
 * this site" and "sort tabs by site", the same grouping the domain tag suggestions use.
 */
export function siteOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const host = hostOf(url);
  if (host === undefined) return undefined;
  return registrableDomain(host) ?? host;
}
