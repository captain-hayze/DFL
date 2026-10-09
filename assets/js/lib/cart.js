/**
 * The basket.
 *
 * A deliberately small, dependency-free store. It owns its own persistence and
 * notifies subscribers on every change; nothing else in the codebase is allowed
 * to touch `localStorage` for cart data.
 *
 * Two decisions worth knowing about:
 *
 *  1. Money is integer pence everywhere. Multiplying a float price by a
 *     quantity and summing the results drifts (classic 0.1 + 0.2), and on a
 *     checkout page that drift is visible to the customer. Pounds only ever
 *     appear at the formatting edge.
 *
 *  2. Each line carries its own name, price and image rather than a reference
 *     into a product list. The checkout page can therefore render a complete
 *     basket with no network access at all, which matters because the sheet
 *     fetch can fail or be blocked. `reconcile()` exists to fold fresh sheet
 *     data back in when it *is* available.
 */

const STORAGE_KEY = 'defeast:cart:v1';

/** Hard ceiling per line. Larger runs are wholesale, which is a conversation. */
export const MAX_QTY = 99;

/** @typedef {{slug: string, name: string, pence: number, qty: number, image: string}} CartLine */

/** @type {CartLine[]} */
let lines = [];
/** @type {Set<(lines: CartLine[]) => void>} */
const listeners = new Set();

/* ------------------------------------------------------------------ *
 * Persistence
 * ------------------------------------------------------------------ */

/**
 * Coerce an unknown value into a valid cart line, or null.
 * Anything persisted by an older version, hand-edited, or corrupted is dropped
 * rather than trusted — a bad `pence` would otherwise poison every total.
 * @returns {CartLine|null}
 */
function coerceLine(value) {
  if (!value || typeof value !== 'object') return null;

  const slug = typeof value.slug === 'string' ? value.slug.trim() : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const pence = Number(value.pence);
  const qty = Number(value.qty);

  if (!slug || !name) return null;
  if (!Number.isInteger(pence) || pence < 0) return null;
  if (!Number.isInteger(qty) || qty < 1) return null;

  return {
    slug,
    name,
    pence,
    qty: Math.min(qty, MAX_QTY),
    image: typeof value.image === 'string' ? value.image : '',
  };
}

/** Read the basket from storage. Any failure yields an empty basket. */
function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(coerceLine).filter(Boolean);
  } catch {
    // Private mode, disabled storage, or corrupt JSON. An empty basket is a
    // safe, recoverable state; throwing here would break the whole page.
    return [];
  }
}

/** Write the basket to storage, ignoring quota/permission failures. */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  } catch {
    // Storage unavailable or full. The in-memory basket still works for this
    // page view, which is better than surfacing an error the customer cannot act on.
  }
}

function emit() {
  const snapshot = items();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch (error) {
      // One bad subscriber must not stop the others updating.
      console.error('[defeast] cart subscriber failed', error);
    }
  });
}

function commit() {
  save();
  emit();
}

lines = load();

// Keep multiple open tabs in step. `storage` only fires in *other* tabs, so
// there is no feedback loop with our own writes.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    lines = load();
    emit();
  });
}

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

/** A defensive copy, so callers cannot mutate internal state by accident. */
export function items() {
  return lines.map((line) => ({ ...line }));
}

/** Total number of individual units in the basket (not the number of lines). */
export function count() {
  return lines.reduce((total, line) => total + line.qty, 0);
}

/** Number of distinct products in the basket. */
export function lineCount() {
  return lines.length;
}

/** Order subtotal in integer pence. */
export function subtotal() {
  return lines.reduce((total, line) => total + line.pence * line.qty, 0);
}

export function isEmpty() {
  return lines.length === 0;
}

/** Current quantity of one product, or 0. */
export function qtyOf(slug) {
  return lines.find((line) => line.slug === slug)?.qty ?? 0;
}

/* ------------------------------------------------------------------ *
 * Writes
 * ------------------------------------------------------------------ */

/** Clamp any user- or storage-supplied quantity into range. */
function clampQty(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(Math.max(n, 1), MAX_QTY);
}

/**
 * Add a product, or increase its quantity if already present.
 * @param {{slug: string, name: string, pence: number, image?: string}} product
 * @param {number} [qty=1]
 * @returns {number} the resulting quantity for that line
 */
export function add(product, qty = 1) {
  const line = coerceLine({ ...product, qty: clampQty(qty) });
  if (!line) {
    console.warn('[defeast] ignored an invalid basket item', product);
    return 0;
  }

  const existing = lines.find((l) => l.slug === line.slug);
  if (existing) {
    existing.qty = clampQty(existing.qty + line.qty);
    // Trust the freshest name/price/image we were handed.
    existing.name = line.name;
    existing.pence = line.pence;
    if (line.image) existing.image = line.image;
    commit();
    return existing.qty;
  }

  lines.push(line);
  commit();
  return line.qty;
}

/**
 * Set an exact quantity. A quantity of 0 or less removes the line, which is
 * what a customer stepping down from 1 expects to happen.
 * @returns {number} the resulting quantity, or 0 if removed
 */
export function setQty(slug, qty) {
  const index = lines.findIndex((line) => line.slug === slug);
  if (index === -1) return 0;

  const n = Math.floor(Number(qty));
  if (!Number.isFinite(n) || n < 1) {
    lines.splice(index, 1);
    commit();
    return 0;
  }

  lines[index].qty = clampQty(n);
  commit();
  return lines[index].qty;
}

export function remove(slug) {
  const before = lines.length;
  lines = lines.filter((line) => line.slug !== slug);
  if (lines.length !== before) commit();
}

export function clear() {
  if (!lines.length) return;
  lines = [];
  commit();
}

/**
 * Fold fresh sheet data back into the basket.
 *
 * A basket can sit in storage for days while the sheet moves on underneath it.
 * Showing a stale price at checkout and then correcting it over WhatsApp is a
 * bad experience, so on every load we re-validate against live products:
 *
 *  - price changed  → update, and report it so the UI can say so
 *  - product gone   → drop the line, and report it
 *  - name or image changed → update quietly, since neither affects the total
 *
 * Reporting rather than silently fixing matters: the customer should be told
 * their total moved before they commit to the order, not after.
 *
 * @param {Array<{slug: string, name: string, price: {pence: number|null}, localImage?: string, image?: string}>} products
 * @returns {{repriced: Array<{name: string, from: number, to: number}>, removed: string[]}}
 */
export function reconcile(products) {
  if (!Array.isArray(products) || !products.length) {
    return { repriced: [], removed: [] };
  }

  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const repriced = [];
  const removed = [];
  let changed = false;

  lines = lines.filter((line) => {
    const product = bySlug.get(line.slug);

    // Dropped from the sheet, or no longer has a usable price.
    if (!product || product.price?.pence === null || product.price?.pence === undefined) {
      removed.push(line.name);
      changed = true;
      return false;
    }

    const pence = Number(product.price.pence);
    if (Number.isInteger(pence) && pence !== line.pence) {
      repriced.push({ name: product.name || line.name, from: line.pence, to: pence });
      line.pence = pence;
      changed = true;
    }

    if (product.name && product.name !== line.name) {
      line.name = product.name;
      changed = true;
    }

    const image = product.localImage || product.image;
    if (image && image !== line.image) {
      line.image = image;
      changed = true;
    }

    return true;
  });

  if (changed) commit();
  return { repriced, removed };
}

/* ------------------------------------------------------------------ *
 * Subscriptions
 * ------------------------------------------------------------------ */

/**
 * Subscribe to basket changes. Fires immediately with the current state so a
 * subscriber never has to separately prime itself.
 * @param {(lines: CartLine[]) => void} fn
 * @returns {() => void} unsubscribe
 */
export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  fn(items());
  return () => listeners.delete(fn);
}
