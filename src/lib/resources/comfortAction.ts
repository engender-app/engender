/* What a comfort list entry can hand over to the phone. The entry is the person's own words,
   so this only reads it: a phone number becomes a call (or a text, when the entry says to
   text), an e-mail address opens the mail app, a web address opens as a link, anything else
   has no action. One action per entry, in that order. Nothing here sends anything; the
   phone's own dialler, messages, mail or browser takes over, as on Resources.

   A wrong call in a bad moment costs far more than a missed number costs one long press, so
   every rule below errs towards no action: a number must be written the way phone numbers are
   (Polish, international, UK or US shapes, or a short helpline), never just a run of digits,
   and an address needs a real top-level domain. comfortAction.test.ts holds the cases on each
   side of every rule. */

export type ComfortAction = {
  kind: 'call' | 'text' | 'email' | 'open';
  href: string;
};

/** A tel: URI takes no spaces and no punctuation, and 0048 is how a number says +48. Resources
    dials through this too, so there is one normaliser. */
export const telUri = (phone: string): string => {
  const compact = phone.replace(/[^\d+]/g, '');
  return `tel:${compact.startsWith('00') ? `+${compact.slice(2)}` : compact}`;
};

/* A short list, deliberately: the endings Resources and the usual mail providers use. Any
   dot-separated word is not an address ("notes.txt", "e.g.", "3.5"). */
const TLDS = 'pl|com|org|net|eu|uk|io|info|de|fyi|gov';
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN = `(?:${LABEL}\\.)+(?:${TLDS})`;

const SCHEME_OR_WWW = /(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const BARE_DOMAIN = new RegExp(`(${DOMAIN})(\\/[^\\s<>"]*)?`, 'gi');
const EMAIL = new RegExp(`[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@${DOMAIN}`, 'gi');
const NUMBER_RUN = /\+?\(?\d[\d () -]*\d/g;

const TEXT_WORDS = /\b(?:text|sms|message|msg|napisz)\b|\b(?:wiadomo|esemes)\p{L}*/iu;
/* A bare 112 or 997 is also a count of steps, so it needs an entry that talks about calling. */
const CALL_WORDS = /\b(?:call|ring|dial|phone|tel|emergency|police|ambulance)\b|zadzwo|dzwo|telefon|pogotowi|policj|stra[żz]|alarm/iu;
/* A number straight after one of these names something else: an id, an order, an account. */
const NOT_A_PHONE_BEFORE =
  /(?:^|[^\p{L}])(?:nr|no|order|zam\p{L}*|ref|reference|id|pesel|nip|regon|krs|konto|konta|account|acct|iban|swift|faktur\p{L}*|fv|invoice|tracking|kod|code|pin|otp|paczk\p{L}*|przesy\p{L}*|ticket|case|sygn|isbn|kart\p{L}*|card|dow[óo]d|paszport|passport)[\s.:#=_-]*$/iu;
/* The mobile prefixes of Polish operators. */
const POLISH_MOBILE = /^(?:45|50|51|53|57|60|66|69|72|73|78|79|88)/;
const CURRENCY_BEFORE = /[$€£#]\s*$/;
const UNIT_AFTER = /^\s*(?:zł|zl|pln|eur|usd|gbp|chf|[$€£%]|kg|km|mg|ml|cm|kcal)/iu;
const GLUED_BEFORE = /[\p{L}\p{N}_.,/:#$€£+@-]/u;

/** The number is a phone number by its shape, or it is nothing. `digits` is every digit in the
    run, `lens` the size of each group as written. */
function isPhoneShape(raw: string, entry: string): boolean {
  const tokens = raw.replace(/[()+]/g, ' ').split(/[\s -]+/).filter(Boolean);
  const lens = tokens.map((t) => t.length).join('-');
  const digits = tokens.join('');
  const national9 = (rest: string) => rest.length === 9 && rest[0] !== '0';

  if (raw.startsWith('+')) {
    if (digits.length < 8 || digits.length > 15 || digits[0] === '0') return false;
    return digits.startsWith('48') ? national9(digits.slice(2)) : true;
  }
  if (digits.startsWith('0048')) return digits.length === 13 && national9(digits.slice(4));

  if (digits.length === 9 && digits[0] !== '0') {
    if (lens === '3-3-3' || lens === '2-3-2-2') return true;
    /* Written without spaces: only a mobile prefix is taken (a REGON or any other nine digits is not). */
    if (lens === '9') return POLISH_MOBILE.test(digits);
    return lens === '3-2-4' && tokens[0] === '800';
  }
  if (digits.length === 6 && digits.startsWith('116')) return lens === '3-3' || lens === '6';
  if (['112', '997', '998', '999'].includes(digits)) return entry.trim() === raw.trim() || CALL_WORDS.test(entry);
  if (digits.length === 10 && lens === '3-3-4') return /[2-9]/.test(digits[0]);
  if (digits.length === 11 && lens === '1-3-3-4') return digits[0] === '1' && /[2-9]/.test(digits[1]);
  if (digits.length === 11 && digits.startsWith('0') && !digits.startsWith('00')) return ['3-4-4', '5-6', '4-3-4'].includes(lens);
  return false;
}

function phoneIn(entry: string): string | null {
  for (const match of entry.matchAll(NUMBER_RUN)) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    if (start > 0 && GLUED_BEFORE.test(entry[start - 1])) continue;
    const next = entry[end] ?? '';
    const after = entry.slice(end);
    if (/[\p{L}\p{N}_]/u.test(next) || /^[.,:/]\d/.test(after) || /^\.\p{L}/u.test(after)) continue;
    const before = entry.slice(0, start);
    if (NOT_A_PHONE_BEFORE.test(before) || CURRENCY_BEFORE.test(before) || UNIT_AFTER.test(after)) continue;
    if (isPhoneShape(raw, entry)) return raw;
  }
  return null;
}

const trimEnd = (value: string) => value.replace(/[.,;:!?)\]]+$/, '');
const alnum = /[\p{L}\p{N}_]/u;

/** Where a scheme or www. address sits in the entry, so an e-mail inside one is not an e-mail. */
function urlSpans(entry: string): Array<[number, number]> {
  return [...entry.matchAll(SCHEME_OR_WWW)].map((m) => [m.index, m.index + m[0].length]);
}

function emailIn(entry: string): string | null {
  const spans = urlSpans(entry);
  for (const match of entry.matchAll(EMAIL)) {
    const address = match[0];
    const start = match.index;
    const end = start + address.length;
    if (spans.some(([from, to]) => start >= from && start < to)) continue;
    if (start > 0 && /[\p{L}\p{N}_.%+@/-]/u.test(entry[start - 1])) continue;
    if (/[@%+_-]/.test(entry[end] ?? '') || alnum.test(entry[end] ?? '') || entry[end] === '/') continue;
    if (/^\.[a-z0-9]/i.test(entry.slice(end))) continue;
    if (address.split('@')[0].includes('..')) continue;
    return address;
  }
  return null;
}

/* The person's own address, as a link the phone's browser opens. The app never requests
   it. The build scanner (scripts/scan-build-urls.mjs) allows this one template only as the
   other branch of this exact scheme test, so keep both in this shape. */
function webHref(found: string): string {
  return /^https?:/i.test(found) ? found : `https://${found}`;
}

function addressIn(entry: string): string | null {
  const full = SCHEME_OR_WWW.exec(entry);
  SCHEME_OR_WWW.lastIndex = 0;
  if (full) {
    const found = trimEnd(full[0]);
    return webHref(found);
  }
  for (const match of entry.matchAll(BARE_DOMAIN)) {
    const start = match.index;
    const domainEnd = start + match[1].length;
    if (start > 0 && /[\p{L}\p{N}_@./%+-]/u.test(entry[start - 1])) continue;
    if (!match[2]) {
      const next = entry[domainEnd] ?? '';
      if (/[\w@-]/.test(next) || /^\.[a-z0-9]/i.test(entry.slice(domainEnd))) continue;
    }
    const labels = match[1].split('.');
    const registrable = labels[labels.length - 2];
    if (/^\d+$/.test(registrable) && registrable.length < 4) continue;
    return webHref(trimEnd(match[1] + (match[2] ?? '')));
  }
  return null;
}

export function comfortAction(text: string): ComfortAction | null {
  const phone = phoneIn(text);
  if (phone) {
    return { kind: TEXT_WORDS.test(text) ? 'text' : 'call', href: TEXT_WORDS.test(text) ? telUri(phone).replace('tel:', 'sms:') : telUri(phone) };
  }
  const mail = emailIn(text);
  if (mail) return { kind: 'email', href: `mailto:${mail}` };
  const address = addressIn(text);
  if (address) {
    try {
      return { kind: 'open', href: new URL(address).href };
    } catch {
      return null;
    }
  }
  return null;
}
