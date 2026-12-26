// The pure half of publiSH's invite-only intake (publish.lefthanddev.com/join, decided 2026-12-09): what
// the person types, how it is checked, the site key the platform picks, and the request file the owner's
// command carries to scripts/provision-site.ts. No database and no Next imports, so the script can use it.
//
// Nothing the person typed is ever put on a command line. The owner's command writes a base64 request
// file and the script reads it; base64 has no characters a shell treats as special, and the script checks
// every field again (parseRequestFile) rather than trusting the file.
// Relative imports only: scripts/provision-site.ts runs this under tsx.
import { LIMITS, TONES } from './join-constants';
import { slugFromTitle } from './page-slugs';
import { BUSINESS_KINDS, isBusinessKind, type BusinessKind } from './privacy-kinds';
import { RUNTIME_TEMPLATE_KEYS, isSafeSiteKey } from './site-config';
import { cleanProfile, type SiteProfile } from './site-profile';
import { SITES } from './sites';

/** An invite works for this many days after the owner makes it. */
export const INVITE_DAYS = 14;
export { REQUEST_KEEP_DAYS } from './join-purge';

export { KIND_LABELS, KINDS, LIMITS, TONES } from './join-constants';
export type Tone = (typeof TONES)[number];

export interface JoinAnswers {
  name: string;
  email: string;
  kind: BusinessKind;
  offer: string;
  tone: Tone | '';
  city: string;
  hours: string;
  ownsDomain: boolean;
  domain: string;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(CONTROL, '').trim().slice(0, max) : '');
const oneLine = (v: unknown, max: number) => text(v, max).replace(/\s*\n\s*/g, ' ');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;

export type Cleaned = { ok: true; value: JoinAnswers } | { ok: false; error: string };

/** Checks the form's answers. A wrong one gets a sentence the person can act on. */
export function cleanAnswers(raw: unknown): Cleaned {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const name = oneLine(o.name, LIMITS.name);
  if (!name) return { ok: false, error: 'Type the name of your business.' };
  const email = oneLine(o.email, LIMITS.email).toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Type an email address, like name@example.com.' };
  if (!isBusinessKind(o.kind)) return { ok: false, error: 'Pick the kind of business.' };
  const offer = text(o.offer, LIMITS.offer);
  if (!offer) return { ok: false, error: 'Say in a sentence what you sell or offer.' };
  const tone = typeof o.tone === 'string' && o.tone !== '' ? o.tone : '';
  if (tone !== '' && !(TONES as readonly string[]).includes(tone)) return { ok: false, error: 'Pick one of the tones, or leave it empty.' };
  const ownsDomain = o.ownsDomain === true;
  let domain = '';
  if (ownsDomain) {
    domain = oneLine(o.domain, LIMITS.domain).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    if (domain && !DOMAIN_RE.test(domain)) return { ok: false, error: 'Type the domain like example.com, or leave it empty.' };
  }
  return {
    ok: true,
    value: { name, email, kind: o.kind, offer, tone: tone as Tone | '', city: oneLine(o.city, LIMITS.city), hours: text(o.hours, LIMITS.hours), ownsDomain, domain },
  };
}

/** The answers in the shape of the site's Get started questionnaire (lib/site-profile.ts). */
export function answersToProfile(a: JoinAnswers): Partial<SiteProfile> {
  return {
    name: a.name,
    about: a.offer,
    email: a.email,
    area: a.city,
    hours: a.hours
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10)
      .map((days) => ({ days: days.slice(0, 40), time: '' })),
    domain: a.ownsDomain ? a.domain : '',
    // The tone they picked has no question of its own in Get started; it lives in "Anything else" so it survives
    // when the request's answers are removed ("built"), and so a person or later AI drafting can read it.
    notes: a.tone ? `How they want the site to feel: ${a.tone}.` : '',
  };
}

/**
 * A site key from a business name: lower-case, DNS safe, at most 24 characters, and not in `taken`, not a
 * built-in site. Numbers are added until it is free ("hannas-bakery-2").
 */
export function chooseSiteKey(name: string, taken: ReadonlySet<string>): string {
  let base = slugFromTitle(name).slice(0, 24).replace(/-+$/g, '').replace(/--+/g, '-');
  if (!/^[a-z]/.test(base)) base = `site-${base}`.replace(/-+$/g, '');
  if (base.length < 3) base = `${base}-site`.replace(/^-/, 'site');
  for (let n = 1; n < 1000; n++) {
    const key = n === 1 ? base : `${base}-${n}`;
    if (isSafeSiteKey(key) && !taken.has(key) && !Object.prototype.hasOwnProperty.call(SITES, key)) return key;
  }
  throw new Error('Could not find a free site key');
}

/** What the owner's command carries to scripts/provision-site.ts. Version 1. */
export interface RequestFile {
  version: 1;
  key: string;
  name: string;
  email: string;
  kind: BusinessKind;
  template: string;
  profile: Partial<SiteProfile>;
}

export function buildRequestFile(row: { key: string; template: string; answers: JoinAnswers }): RequestFile {
  return { version: 1, key: row.key, name: row.answers.name, email: row.answers.email, kind: row.answers.kind, template: row.template, profile: answersToProfile(row.answers) };
}

export interface ParsedRequest {
  key: string;
  name: string;
  email: string;
  kind: BusinessKind;
  template: string;
  /** Cleaned with the questionnaire's own checks. Photos are dropped (only a site's own uploads count). */
  profile: SiteProfile;
}

/** Reads a request file again, with every check. Throws a sentence on anything wrong. Used by the script. */
export function parseRequestFile(textIn: string): ParsedRequest {
  let v: unknown;
  try {
    v = JSON.parse(textIn);
  } catch {
    throw new Error('The request file is not valid JSON.');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('The request file must be one JSON object.');
  const o = v as Record<string, unknown>;
  if (o.version !== 1) throw new Error('The request file is not version 1.');
  if (typeof o.key === 'string' && Object.prototype.hasOwnProperty.call(SITES, o.key)) throw new Error(`"${o.key}" is a built-in site.`);
  if (!isSafeSiteKey(o.key)) throw new Error('The request file has no safe site key.');
  const name = oneLine(o.name, LIMITS.name);
  if (!name) throw new Error('The request file has no name.');
  const email = oneLine(o.email, LIMITS.email).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error('The request file has no valid email.');
  if (!isBusinessKind(o.kind)) throw new Error(`The kind must be one of ${BUSINESS_KINDS.join(', ')}.`);
  if (typeof o.template !== 'string' || !RUNTIME_TEMPLATE_KEYS.includes(o.template)) throw new Error('The request file has no known template.');
  return { key: o.key, name, email, kind: o.kind, template: o.template, profile: cleanProfile(o.profile, () => false) };
}

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/**
 * The command the owner pastes in the publiSH folder, after a build. The only variable part is the base64
 * blob: letters, digits, + / and =, which a shell never treats as special, inside single quotes anyway.
 */
export function provisionCommand(file: RequestFile, stagingBoard = false): string {
  const blob = b64(JSON.stringify(file));
  if (!/^[A-Za-z0-9+/=]+$/.test(blob)) throw new Error('base64 produced an unexpected character');
  const boardFlag = stagingBoard ? ' --staging-board' : '';
  return '( if [ -z "${PUBLISH_PREVIEW_PASSWORD_MASTER_FILE-}" ]; then echo "Set the preview password master file path for this board." >&2; exit 1; fi' +
    `; f=$(mktemp) && trap 'rm -f "$f"' EXIT` +
    ` && echo '${blob}' | base64 -d > "$f"` +
    ` && npx tsx scripts/provision-site.ts --request "$f" --preview-password-master-file "$PUBLISH_PREVIEW_PASSWORD_MASTER_FILE"${boardFlag} --apply )`;
}
