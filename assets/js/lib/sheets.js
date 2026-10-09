/**
 * Sheet parsing, normalisation and markup rendering.
 *
 * This module is imported by BOTH `scripts/build.mjs` (to pre-render markup
 * into the HTML for crawlers) and by the browser (to refresh that markup from
 * the live sheet). Keeping one implementation means the server-rendered and
 * client-rendered DOM can never drift apart.
 *
 * No Node- or DOM-specific APIs are used here.
 */

import { WHATSAPP_NUMBER, PRODUCT_HEADERS } from './site.js';

/* ------------------------------------------------------------------ *
 * CSV parsing
 * ------------------------------------------------------------------ */

/**
 * Parse a CSV string into rows of raw string cells.
 * Handles quoted fields containing commas/newlines and doubled ("") escapes.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const input = String(text ?? '').replace(/\r\n?/g, '\n');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/** Collapse a header label to a lookup key: lowercase alphanumerics only. */
export function headerKey(label) {
  return String(label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Parse CSV into records keyed by normalised header name.
 * Google Sheets pads every row out to the full used range, so unnamed trailing
 * columns and fully empty rows are discarded.
 * @param {string} text
 * @returns {Array<Record<string, string>>}
 */
export function parseCsvToObjects(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const headers = rows[0].map((h) => h.trim());

  let lastNamed = -1;
  headers.forEach((h, i) => {
    if (h !== '') lastNamed = i;
  });
  if (lastNamed === -1) return [];

  const keys = headers.slice(0, lastNamed + 1).map(headerKey);

  return rows
    .slice(1)
    .map((cells) => {
      const record = {};
      keys.forEach((key, i) => {
        if (!key) return;
        record[key] = (cells[i] ?? '').trim();
      });
      return record;
    })
    .filter((record) => Object.values(record).some((v) => v !== ''));
}

/** Read the first non-empty value matching any of the given header aliases. */
export function pick(record, aliases) {
  for (const alias of aliases) {
    const value = record[headerKey(alias)];
    if (value) return value;
  }
  return '';
}

/* ------------------------------------------------------------------ *
 * Formatting helpers
 * ------------------------------------------------------------------ */

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape a value for interpolation into HTML text or a quoted attribute. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** URL-safe slug used for card anchors, image filenames and cart keys. */
export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Turn a sheet price cell into integer pence.
 *
 * Money is carried as pence everywhere in this codebase so that quantity
 * multiplication and subtotals are exact integer arithmetic — floats would
 * drift (0.1 + 0.2) once an order has a few lines on it.
 *
 * Accepts "5", "£5", "5.50", "£1,250.00" and similar.
 * @returns {number|null} null when the cell is empty or non-numeric.
 */
export function parsePence(value) {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/[^0-9.\-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const pounds = Number(cleaned);
  if (!Number.isFinite(pounds)) return null;
  return Math.round(pounds * 100);
}

/**
 * Format integer pence as sterling.
 * Whole pounds drop the ".00" because "£5" reads better on a price tag than
 * "£5.00"; anything with pence keeps both decimal places.
 * @param {number|null} pence
 */
export function formatGbp(pence) {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return '';
  const pounds = pence / 100;
  const hasPence = pence % 100 !== 0;
  return `\u00a3${pounds.toLocaleString('en-GB', {
    minimumFractionDigits: hasPence ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Turn a sheet image cell into a URL an <img> can actually load.
 * Google Drive "share" links (drive.google.com/file/d/ID/view?usp=sharing,
 * open?id=ID, uc?id=ID) are HTML pages, not images, so they are rewritten to
 * Drive's thumbnail endpoint. Any other URL is returned unchanged.
 * The file must be shared as "Anyone with the link can view".
 * @param {string} value
 * @returns {string}
 */
export function directImageUrl(value) {
  const url = String(value ?? '').trim();
  if (!url) return '';

  const match =
    url.match(/drive\.google\.com\/file\/d\/([\w-]+)/) ||
    url.match(/drive\.google\.com\/(?:open|uc|thumbnail)\?(?:[^#]*&)?id=([\w-]+)/) ||
    url.match(/docs\.google\.com\/uc\?(?:[^#]*&)?id=([\w-]+)/);

  return match ? `https://drive.google.com/thumbnail?id=${match[1]}&sz=w1000` : url;
}

/** Lookup key for a category label: case-insensitive, ignoring trailing dots. */
export function categoryKey(label) {
  return String(label ?? '')
    .toLowerCase()
    .replace(/[\s.]+$/, '')
    .trim();
}

/** Split a comma-separated category cell into unique, tidy labels. */
export function splitCategories(value) {
  const seen = new Set();
  return String(value ?? '')
    .split(/[,;|]/)
    .map((c) => c.trim().replace(/\.+$/, '').trim())
    .filter((c) => {
      const key = categoryKey(c);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Categories for a product, tolerating older cached JSON without `categories`. */
const categoriesOf = (product) =>
  product.categories?.length ? product.categories : splitCategories(product.category);

/* ------------------------------------------------------------------ *
 * Normalisation
 * ------------------------------------------------------------------ */

/**
 * @typedef {Object} Product
 * @property {string} name
 * @property {string} slug                 Stable id; doubles as the cart key.
 * @property {string} description
 * @property {string} image                Remote (Drive) URL.
 * @property {string} [localImage]         Build-cached path, preferred when set.
 * @property {string} category             All categories, comma-joined.
 * @property {string[]} categories
 * @property {string} availability
 * @property {string} sku
 * @property {string} size
 * @property {{raw: string, pence: number|null, display: string, onRequest: boolean}} price
 */

/**
 * Convert raw sheet records into the product shape used by the templates.
 * Rows without a product name are dropped.
 * @param {Array<Record<string,string>>} records
 * @returns {Product[]}
 */
export function normalizeProducts(records) {
  const seen = new Map();

  return records
    .map((record) => {
      const name = pick(record, PRODUCT_HEADERS.name);
      if (!name) return null;

      const rawPrice = pick(record, PRODUCT_HEADERS.price);
      const pence = parsePence(rawPrice);

      // The category column is optional. Unlike the jewellery site we do NOT
      // invent a fallback label here: an empty list lets the shop hide the
      // filter chips entirely rather than show one meaningless chip.
      const categories = splitCategories(pick(record, PRODUCT_HEADERS.category));

      // Guarantee unique slugs even if two rows share a name.
      let slug = slugify(name);
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      if (count > 0) slug = `${slug}-${count + 1}`;

      return {
        name,
        slug,
        description: pick(record, PRODUCT_HEADERS.description),
        image: directImageUrl(pick(record, PRODUCT_HEADERS.image)),
        category: categories.join(', '),
        categories,
        availability: pick(record, PRODUCT_HEADERS.availability),
        sku: pick(record, PRODUCT_HEADERS.sku),
        size: pick(record, PRODUCT_HEADERS.size),
        price: {
          raw: rawPrice,
          pence,
          display: pence === null ? 'Price on request' : formatGbp(pence),
          onRequest: pence === null,
        },
      };
    })
    .filter(Boolean);
}

/**
 * Unique categories for the filter chips, most-used first.
 * Matching is case-insensitive; the first spelling seen is used as the label.
 * @returns {Array<{key: string, label: string}>}
 */
export function collectCategories(products) {
  const found = new Map();
  products.forEach((p) => {
    categoriesOf(p).forEach((label) => {
      const key = categoryKey(label);
      const entry = found.get(key) ?? { key, label, count: 0 };
      entry.count += 1;
      found.set(key, entry);
    });
  });
  return [...found.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ key, label }) => ({ key, label }));
}

/* ------------------------------------------------------------------ *
 * WhatsApp links
 * ------------------------------------------------------------------ */

/**
 * Build a wa.me deep link. `wa.me` opens the native app on mobile and
 * WhatsApp Web on desktop, so one URL covers both.
 * @param {string} message Plain text; encoded here.
 * @param {string} [number]
 */
export function whatsappUrl(message, number = WHATSAPP_NUMBER) {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/**
 * Single-item enquiry, used as the no-JavaScript fallback on a product card.
 * With JS enabled the card adds to the basket instead.
 * @param {Product} product
 */
export function productMessage(product) {
  const lines = ['Hello Defeast,', '', `I would like to order: ${product.name}`];
  if (product.price.pence !== null) lines.push(`Price: ${product.price.display}`);
  lines.push('', 'Please let me know availability and delivery.');
  return lines.join('\n');
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

/**
 * Pick the best image source: the build-cached local copy when we have one,
 * otherwise the remote Drive thumbnail. A product added to the sheet after the
 * last build has no local copy yet, and still shows its picture this way.
 */
export function imageSrc(product) {
  return product.localImage || directImageUrl(product.image);
}

/**
 * Render one product card.
 *
 * The card is a self-contained unit of cart data: `data-slug`, `data-name` and
 * `data-pence` are everything `cart.add()` needs, so the cart never has to look
 * a product back up from a list that may have refreshed underneath it.
 *
 * @param {Product} product
 * @returns {string} HTML
 */
export function renderProductCard(product) {
  const name = escapeHtml(product.name);
  const description = escapeHtml(product.description);
  const initial = escapeHtml((product.name.trim()[0] || 'D').toUpperCase());
  const slug = escapeHtml(product.slug);

  const src = imageSrc(product);
  // If the cached copy 404s, fall back to Drive once, then to the lettered
  // plate. `onerror` is cleared first so a failing fallback cannot loop.
  const remote = directImageUrl(product.image);
  const fallback =
    remote && remote !== src
      ? `this.onerror=null;this.src='${escapeHtml(remote)}';`
      : `this.closest('.card__media').dataset.fallback='true';this.remove();`;

  const media = src
    ? `<img class="card__img" src="${escapeHtml(src)}" alt="${name}"
          loading="lazy" decoding="async" width="600" height="600" referrerpolicy="no-referrer"
          onerror="${fallback}">`
    : '';

  const categories = categoriesOf(product);
  const eyebrow = categories.length
    ? `<p class="card__eyebrow">${escapeHtml(categories.join(' \u00b7 '))}</p>`
    : '';

  const size = product.size
    ? `<p class="card__size">${escapeHtml(product.size)}</p>`
    : '';

  const availability = product.availability
    ? `<p class="card__stock">${escapeHtml(product.availability)}</p>`
    : '';

  // Price-on-request items cannot be added to a basket with a known total, so
  // they get a direct enquiry link instead of a quantity control.
  const action = product.price.onRequest
    ? `<a class="btn btn--solid card__ask" href="${escapeHtml(
        whatsappUrl(productMessage(product))
      )}" target="_blank" rel="noopener">Ask for a price</a>`
    : `<div class="card__buy">
      <div class="qty" data-qty>
        <button type="button" class="qty__btn" data-qty-down aria-label="Fewer ${name}">&minus;</button>
        <input class="qty__input" type="number" inputmode="numeric" value="1" min="1" max="99"
               step="1" aria-label="Quantity of ${name}" data-qty-input>
        <button type="button" class="qty__btn" data-qty-up aria-label="More ${name}">+</button>
      </div>
      <button type="button" class="btn btn--solid card__add" data-add-to-cart>Add to basket</button>
    </div>
    <noscript>
      <a class="btn btn--solid" href="${escapeHtml(whatsappUrl(productMessage(product)))}"
         target="_blank" rel="noopener">Order on WhatsApp</a>
    </noscript>`;

  return `<article class="card" id="${slug}"
    data-slug="${slug}"
    data-name="${name}"
    data-pence="${product.price.pence ?? ''}"
    data-image="${escapeHtml(src)}"
    data-categories="${escapeHtml(categories.map(categoryKey).join('|'))}"
    data-search="${escapeHtml(`${product.name} ${product.description} ${categories.join(' ')}`.toLowerCase())}">
  <div class="card__media" data-letter="${initial}">
    ${media}
    <p class="card__price">${escapeHtml(product.price.display)}</p>
  </div>
  <div class="card__body">
    ${eyebrow}
    <h3 class="card__name">${name}</h3>
    <p class="card__desc">${description}</p>
    ${size}
    ${availability}
    ${action}
  </div>
</article>`;
}

/** Render the full product grid, or an honest empty state. */
export function renderProductGrid(products) {
  if (!products.length) {
    return `<p class="grid-empty">The kitchen list is being updated. Please <a href="${escapeHtml(
      whatsappUrl('Hello Defeast, please tell me what you have available this week.')
    )}" target="_blank" rel="noopener">message us on WhatsApp</a> for what is available this week.</p>`;
  }
  return products.map(renderProductCard).join('\n');
}

/** Chips shown before the rest are tucked behind a "More" toggle. */
const VISIBLE_CHIPS = 10;

/**
 * Render the category filter chips.
 * Returns an empty string when the sheet has no Category column, so the shop
 * shows search alone rather than a lone meaningless "All" chip.
 * @param {Array<{key: string, label: string}>} categories from collectCategories
 */
export function renderCategoryFilters(categories) {
  if (!categories.length) return '';

  const chips = [{ key: 'all', label: 'Everything' }, ...categories];
  const markup = chips.map(({ key, label }, i) => {
    const extra = i > VISIBLE_CHIPS;
    return `<button type="button" class="chip${i === 0 ? ' is-active' : ''}${
      extra ? ' chip--extra' : ''
    }"${extra ? ' hidden' : ''}
        data-filter="${escapeHtml(key)}" aria-pressed="${i === 0}">${escapeHtml(label)}</button>`;
  });
  if (chips.length > VISIBLE_CHIPS + 1) {
    markup.push(
      '<button type="button" class="chip chip--more" data-chips-more aria-expanded="false">More</button>'
    );
  }
  return markup.join('\n');
}
