/**
 * Turning a basket plus delivery details into the message Defeast receives.
 *
 * Kept separate from both the cart store and the DOM so the exact wording of
 * an order can be reasoned about (and changed) in one place. The output is
 * plain text: WhatsApp has no rich formatting we can rely on, and plain text
 * is what the kitchen will read off a phone while packing.
 */

import { formatGbp, whatsappUrl } from './sheets.js';

/**
 * Practical ceiling for a `wa.me` URL.
 *
 * There is no single published limit — it varies by browser, by OS and by
 * whether WhatsApp Web or the native app handles the link. 2000 characters of
 * *encoded* text is comfortably under every limit we are aware of, and an
 * order would have to be enormous to reach it. Past that point the message is
 * condensed rather than silently truncated, and the full text always stays
 * available to copy.
 */
const MAX_ENCODED_LENGTH = 2000;

/**
 * A short, human-sayable order reference: DF-251009-4821.
 *
 * Date-stamped so the kitchen can sort by it, with a random tail to keep two
 * orders placed in the same minute distinct. This is not a secure identifier
 * and is not meant to be — it exists so a customer can say "I'm chasing
 * DF-251009-4821" on the phone.
 */
export function orderReference(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const tail = String(Math.floor(1000 + Math.random() * 9000));
  return `DF-${stamp}-${tail}`;
}

/** Collapse whitespace and trim, so stray newlines in a textarea do not bloat the URL. */
const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Multi-line fields keep their line breaks but lose trailing whitespace. */
const tidyMultiline = (value) =>
  String(value ?? '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n')
    .trim();

/**
 * Format the delivery address block from the checkout form fields.
 * Empty lines are dropped so a two-line address does not arrive with gaps.
 */
function addressLines(details) {
  return [
    tidy(details.address1),
    tidy(details.address2),
    tidy(details.city),
    tidy(details.postcode).toUpperCase(),
  ].filter(Boolean);
}

/**
 * Build the order message.
 *
 * @param {object} params
 * @param {Array<{name: string, pence: number, qty: number}>} params.lines
 * @param {number} params.subtotal    Integer pence.
 * @param {object} params.details     Checkout form values.
 * @param {string} params.reference
 * @param {boolean} [params.condensed] Drop per-unit pricing to save length.
 * @returns {string}
 */
export function buildOrderMessage({ lines, subtotal, details, reference, condensed = false }) {
  const out = [];

  out.push('*NEW ORDER — DEFEAST*');
  out.push(`Ref: ${reference}`);
  out.push('');

  out.push('*Items*');
  lines.forEach((line) => {
    const lineTotal = formatGbp(line.pence * line.qty);
    out.push(
      condensed
        ? `${line.qty} x ${line.name} — ${lineTotal}`
        : `${line.qty} x ${line.name} @ ${formatGbp(line.pence)} = ${lineTotal}`
    );
  });

  out.push('');
  out.push(`*Subtotal: ${formatGbp(subtotal)}*`);
  out.push('(excludes delivery)');
  out.push('');

  out.push('*Deliver to*');
  out.push(tidy(details.name));
  addressLines(details).forEach((line) => out.push(line));
  out.push(`Phone: ${tidy(details.phone)}`);
  if (tidy(details.email)) out.push(`Email: ${tidy(details.email)}`);

  if (tidy(details.date)) {
    out.push('');
    out.push(`Preferred delivery: ${tidy(details.date)}`);
  }

  const note = tidyMultiline(details.note);
  if (note) {
    out.push('');
    out.push('*Notes*');
    out.push(note);
  }

  out.push('');
  out.push('Please confirm availability, the delivery charge and how to pay. Thank you.');

  return out.join('\n');
}

/**
 * Build the final WhatsApp URL, condensing the message if the full version
 * would make an impractically long URL.
 *
 * Returns the message text as well as the URL so the page can offer the exact
 * same content as a copyable fallback — important because a `wa.me` link can
 * fail to open (desktop without WhatsApp, pop-up blocker, in-app browser) and
 * the customer should never lose their order to that.
 *
 * @returns {{url: string, message: string, condensed: boolean}}
 */
export function buildOrderLink(params) {
  const message = buildOrderMessage(params);

  if (encodeURIComponent(message).length <= MAX_ENCODED_LENGTH) {
    return { url: whatsappUrl(message), message, condensed: false };
  }

  const condensed = buildOrderMessage({ ...params, condensed: true });
  return { url: whatsappUrl(condensed), message: condensed, condensed: true };
}
