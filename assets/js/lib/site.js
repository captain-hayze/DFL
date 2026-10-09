/**
 * Constants shared by the Node build script and the browser runtime.
 * Plain ESM with no Node- or DOM-specific APIs so both can import it directly.
 */

/** Canonical origin, used to build absolute links inside WhatsApp messages. */
export const SITE_URL = 'https://defeast.co.uk';

/** Digits only, E.164 without the leading plus — the wa.me link format. */
export const WHATSAPP_NUMBER = '447984169309';

export const SHEET_IDS = {
  products: '1JiZ0_oRpyU-ctnD2fzBqduhEYIrAa0vhOW4ic0gb8pk',
};

/**
 * The gviz CSV endpoint works for any sheet shared as
 * "anyone with the link can view" and needs no API key.
 */
export const csvUrl = (id) =>
  `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv`;

export const SHEET_URLS = {
  products: csvUrl(SHEET_IDS.products),
};

/**
 * Accepted header spellings per field. The product sheet column names can vary;
 * both the correct spelling and common variations are accepted so fixing a typo
 * in the sheet cannot break the site.
 * Price, Category, Availability and SKU are optional columns — they render
 * only when the sheet actually provides them.
 */
export const PRODUCT_HEADERS = {
  name: ['Product Name', 'Name', 'Product', 'Title'],
  description: ['Product Description', 'Description', 'Details'],
  image: ['Product Image URL', 'Product Image url', 'Image URL', 'Image', 'Photo'],
  price: ['Price', 'Product Price', 'Amount', 'Cost'],
  category: ['Category', 'Product Categories', 'Collection', 'Type'],
  availability: ['Availability', 'Stock', 'In Stock', 'Status'],
  sku: ['SKU', 'Code', 'Reference', 'Ref'],
  size: ['Size', 'Pack size', 'Quantity'],
  unit: ['Unit', 'Per', 'Measure'],
};

/** Minutes the browser may reuse a cached sheet response for. */
export const CACHE_TTL_MINUTES = 5;
