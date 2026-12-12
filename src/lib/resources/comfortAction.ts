/* What a comfort list entry can hand over to the phone. The entry is the person's own
   words, so this only reads it: a number becomes a call (or a text, when the entry says
   to text), a web address becomes a link, anything else has no action. Nothing here
   sends anything; the phone's own dialler, messages or browser takes over, as on
   Resources. */

export type ComfortAction = {
  kind: 'call' | 'text' | 'open';
  href: string;
  /** What is shown to a screen reader and a person: the number as written, or the host. */
  target: string;
};

/* Seven to fifteen digits, which is what a phone number runs to, with the spaces, dashes
   and brackets people write them with. */
const NUMBER = /(?<![\w+])\+?\d[\d\s().-]{5,}\d(?![\w])/g;
/* A date reads as a long run of digits too. */
const DATE = /^(\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})$/;
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"]+/i;
const TEXT_WORDS = /\b(?:text|sms|message|msg|napisz|wiadomo\p{L}*|esemes\p{L}*)/iu;

function phoneIn(text: string): string | null {
  for (const match of text.matchAll(NUMBER)) {
    const found = match[0].trim();
    const digits = found.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15 && !DATE.test(found)) return found;
  }
  return null;
}

export function comfortAction(text: string): ComfortAction | null {
  const phone = phoneIn(text);
  if (phone) {
    const dialable = phone.replace(/[^\d+]/g, '');
    return TEXT_WORDS.test(text)
      ? { kind: 'text', href: `sms:${dialable}`, target: phone }
      : { kind: 'call', href: `tel:${dialable}`, target: phone };
  }
  const address = ADDRESS.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, '');
  if (address) {
    const href = /^https?:/i.test(address) ? address : `https://${address}`;
    try {
      return { kind: 'open', href, target: new URL(href).host.replace(/^www\./, '') };
    } catch {
      return null;
    }
  }
  return null;
}
