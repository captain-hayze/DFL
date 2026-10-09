/**
 * Browser runtime.
 *
 * The pages already ship with the menu rendered into the HTML at build time,
 * so most of this is progressive enhancement: navigation, the basket, menu
 * filtering, and a background refresh that pulls the latest sheet values so
 * the site stays current between deploys.
 *
 * Every enhancement is independently guarded in `boot()` — a failure in one,
 * or a blocked request to Google, leaves the rest of the page working.
 *
 * The exception is the checkout page, which genuinely cannot work without
 * JavaScript. That page ships a `<noscript>` block pointing at WhatsApp.
 */

import { SHEET_URLS, CACHE_TTL_MINUTES } from './lib/site.js';
import {
  parseCsvToObjects,
  normalizeProducts,
  collectCategories,
  renderProductGrid,
  renderCategoryFilters,
  formatGbp,
  escapeHtml,
  whatsappUrl,
} from './lib/sheets.js';
import * as cart from './lib/cart.js';
import { buildOrderLink, orderReference } from './lib/order.js';

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

/* ------------------------------------------------------------------ *
 * Header & navigation
 * ------------------------------------------------------------------ */

function initHeader() {
  const header = $('[data-header]');
  if (!header) return;

  const update = () => header.classList.toggle('is-stuck', window.scrollY > 8);
  update();
  window.addEventListener('scroll', update, { passive: true });

  // Mark the current page in the nav.
  const page = document.body.dataset.page;
  $$(`[data-nav="${page}"]`).forEach((link) => {
    link.classList.add('is-current');
    link.setAttribute('aria-current', 'page');
  });
}

function initNav() {
  const toggle = $('[data-nav-toggle]');
  const nav = $('#nav');
  if (!toggle || !nav) return;

  const setOpen = (open) => {
    nav.classList.toggle('is-open', open);
    toggle.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });

  window.matchMedia('(min-width: 861px)').addEventListener('change', (event) => {
    if (event.matches) setOpen(false);
  });
}

/* ------------------------------------------------------------------ *
 * Quantity steppers
 * ------------------------------------------------------------------ */

/**
 * Wire a +/- stepper. Delegated from a container so it keeps working after the
 * menu grid is re-rendered from fresh sheet data.
 * @param {HTMLElement} scope
 * @param {(input: HTMLInputElement) => void} [onChange]
 */
function bindSteppers(scope, onChange) {
  if (!scope || scope.dataset.steppersBound === 'true') return;
  scope.dataset.steppersBound = 'true';

  const clamp = (input) => {
    const min = Number(input.min || 1);
    const max = Number(input.max || 99);
    const value = Math.floor(Number(input.value));
    input.value = String(Number.isFinite(value) ? Math.min(Math.max(value, min), max) : min);
  };

  scope.addEventListener('click', (event) => {
    const button = event.target.closest('[data-qty-up], [data-qty-down]');
    if (!button) return;

    const input = $('[data-qty-input]', button.closest('[data-qty]'));
    if (!input) return;

    const step = button.hasAttribute('data-qty-up') ? 1 : -1;
    input.value = String(Number(input.value || 1) + step);
    clamp(input);
    onChange?.(input);
  });

  scope.addEventListener('change', (event) => {
    const input = event.target.closest('[data-qty-input]');
    if (!input) return;
    clamp(input);
    onChange?.(input);
  });
}

/* ------------------------------------------------------------------ *
 * Basket: badge, announcements, drawer
 * ------------------------------------------------------------------ */

/** Tell screen reader users what just happened, without stealing focus. */
function announce(message) {
  const region = $('[data-cart-announce]');
  if (!region) return;
  // Clearing first guarantees the message is re-announced even if identical.
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function initCartBadge() {
  const badges = $$('[data-cart-count]');
  if (!badges.length) return;

  cart.subscribe(() => {
    const count = cart.count();
    badges.forEach((badge) => {
      badge.textContent = String(count);
      badge.hidden = count === 0;
      const label = count === 0 ? 'Basket, empty' : `Basket, ${count} item${count === 1 ? '' : 's'}`;
      badge.closest('[data-cart-toggle]')?.setAttribute('aria-label', label);
    });
  });
}

/** Render the lines inside the drawer. */
function renderDrawerLines(lines) {
  if (!lines.length) {
    return `<p class="cart-drawer__empty">
      Your basket is empty.<br>
      <a href="/menu">Have a look at the menu</a>.
    </p>`;
  }

  return `<ul class="cart-lines">${lines
    .map(
      (line) => `<li class="cart-line" data-slug="${escapeHtml(line.slug)}">
      ${
        line.image
          ? `<img class="cart-line__img" src="${escapeHtml(line.image)}" alt=""
                  width="60" height="60" loading="lazy" referrerpolicy="no-referrer">`
          : '<span class="cart-line__img" aria-hidden="true"></span>'
      }
      <div class="cart-line__info">
        <h4>${escapeHtml(line.name)}</h4>
        <p class="cart-line__price">${escapeHtml(formatGbp(line.pence))} each</p>
        <div class="qty qty--sm" data-qty>
          <button type="button" class="qty__btn" data-qty-down
                  aria-label="Fewer ${escapeHtml(line.name)}">&minus;</button>
          <input class="qty__input" type="number" inputmode="numeric" min="1" max="99" step="1"
                 value="${line.qty}" aria-label="Quantity of ${escapeHtml(line.name)}"
                 data-qty-input data-cart-qty>
          <button type="button" class="qty__btn" data-qty-up
                  aria-label="More ${escapeHtml(line.name)}">+</button>
        </div>
      </div>
      <div class="cart-line__end">
        <p class="cart-line__total">${escapeHtml(formatGbp(line.pence * line.qty))}</p>
        <button type="button" class="cart-line__remove" data-cart-remove
                aria-label="Remove ${escapeHtml(line.name)} from basket">Remove</button>
      </div>
    </li>`
    )
    .join('')}</ul>`;
}

function initCartDrawer() {
  const drawer = $('[data-cart-drawer]');
  const backdrop = $('[data-cart-backdrop]');
  const toggles = $$('[data-cart-toggle]');
  if (!drawer || !toggles.length) return;

  const body = $('[data-cart-body]', drawer);
  const foot = $('[data-cart-foot]', drawer);
  const subtotalEl = $('[data-cart-subtotal]', drawer);

  // Revealed only now that JS is running; before this the markup is inert.
  drawer.hidden = false;
  if (backdrop) backdrop.hidden = false;

  let lastFocused = null;

  const isOpen = () => drawer.classList.contains('is-open');

  const setOpen = (open) => {
    drawer.classList.toggle('is-open', open);
    backdrop?.classList.toggle('is-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    document.body.classList.toggle('has-drawer-open', open);

    toggles.forEach((t) => t.setAttribute('aria-expanded', String(open)));

    if (open) {
      lastFocused = document.activeElement;
      // Focus the close button rather than the panel, so the first Tab lands
      // somewhere predictable.
      $('[data-cart-close]', drawer)?.focus();
    } else {
      lastFocused?.focus?.();
      lastFocused = null;
    }
  };

  // The toggle is an <a href="/checkout"> so it works without JS. Now that JS
  // is here, intercept it into a drawer.
  toggles.forEach((toggle) => {
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', 'cart-drawer');
    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      setOpen(!isOpen());
    });
  });

  drawer.id = drawer.id || 'cart-drawer';

  $('[data-cart-close]', drawer)?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));

  document.addEventListener('keydown', (event) => {
    if (!isOpen()) return;

    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }

    // Keep Tab inside the drawer while it is modal.
    if (event.key !== 'Tab') return;
    const focusable = $$(
      'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      drawer
    ).filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // Line controls, delegated because the body is re-rendered on every change.
  body?.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-cart-remove]');
    if (!remove) return;
    const slug = remove.closest('[data-slug]')?.dataset.slug;
    if (!slug) return;
    const name = cart.items().find((l) => l.slug === slug)?.name ?? 'Item';
    cart.remove(slug);
    announce(`${name} removed from your basket.`);
  });

  bindSteppers(body, (input) => {
    const slug = input.closest('[data-slug]')?.dataset.slug;
    if (slug) cart.setQty(slug, input.value);
  });

  cart.subscribe((lines) => {
    // Preserve focus across the re-render: without this, stepping a quantity
    // from the keyboard throws focus to the top of the drawer on every press.
    const active = document.activeElement;
    const activeSlug = active?.closest?.('[data-slug]')?.dataset.slug;
    const wasQtyInput = active?.hasAttribute?.('data-cart-qty');

    body.innerHTML = renderDrawerLines(lines);
    if (foot) foot.hidden = lines.length === 0;
    if (subtotalEl) subtotalEl.textContent = formatGbp(cart.subtotal());

    if (wasQtyInput && activeSlug) {
      const restored = $(`[data-slug="${CSS.escape(activeSlug)}"] [data-cart-qty]`, body);
      restored?.focus();
      restored?.select?.();
    }
  });

  // Let other modules open the drawer (e.g. after adding to the basket).
  document.addEventListener('defeast:open-cart', () => setOpen(true));
}

/* ------------------------------------------------------------------ *
 * Add to basket
 * ------------------------------------------------------------------ */

function initAddToCart() {
  const grids = $$('[data-product-grid], .menu-grid');
  if (!grids.length) return;

  grids.forEach((grid) => {
    bindSteppers(grid);

    grid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-add-to-cart]');
      if (!button) return;

      const card = button.closest('.card');
      if (!card) return;

      const pence = Number(card.dataset.pence);
      if (!Number.isFinite(pence)) return;

      const qtyInput = $('[data-qty-input]', card);
      const qty = Math.max(1, Math.floor(Number(qtyInput?.value ?? 1)) || 1);

      cart.add(
        {
          slug: card.dataset.slug,
          name: card.dataset.name,
          pence,
          image: card.dataset.image,
        },
        qty
      );

      announce(`${qty} × ${card.dataset.name} added to your basket.`);

      // Confirm on the button itself rather than opening a modal, so the
      // customer keeps their place and can carry on adding things.
      if (!button.dataset.label) button.dataset.label = button.textContent.trim();
      button.classList.add('is-added');
      button.textContent = 'Added \u2713';
      clearTimeout(Number(button.dataset.timer));
      button.dataset.timer = String(
        setTimeout(() => {
          button.classList.remove('is-added');
          button.textContent = button.dataset.label;
        }, 1800)
      );

      // Reset the stepper so the next add does not silently repeat a large qty.
      if (qtyInput) qtyInput.value = '1';
    });
  });
}

/* ------------------------------------------------------------------ *
 * Sheet fetching with a short session cache
 * ------------------------------------------------------------------ */

async function fetchSheet(key, url) {
  const cacheKey = `defeast:${key}`;
  const ttl = CACHE_TTL_MINUTES * 60 * 1000;

  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) {
      const { at, text } = JSON.parse(cached);
      if (Date.now() - at < ttl) return text;
    }
  } catch {
    // Private mode or a corrupt entry; fall through to the network.
  }

  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) return null;
    const text = await response.text();

    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), text }));
    } catch {
      // Storage full or unavailable — not fatal.
    }

    return text;
  } catch {
    return null;
  }
}

/**
 * The build writes `data/products.json` including the locally cached image
 * paths. The CSV does not know about those, so the browser merges the two:
 * live prices and names from the sheet, fast local images from the build.
 * @returns {Promise<Map<string, string>>} slug → local image path
 */
async function fetchImageMap() {
  try {
    const response = await fetch('/data/products.json', { cache: 'force-cache' });
    if (!response.ok) return new Map();
    const products = await response.json();
    return new Map(
      products.filter((p) => p?.slug && p?.localImage).map((p) => [p.slug, p.localImage])
    );
  } catch {
    return new Map();
  }
}

/** Fetch and normalise the live menu, with local images merged back in. */
async function fetchLiveProducts() {
  const [csv, imageMap] = await Promise.all([
    fetchSheet('products', SHEET_URLS.products),
    fetchImageMap(),
  ]);
  if (!csv) return null;

  const products = normalizeProducts(parseCsvToObjects(csv));
  if (!products.length) return null;

  products.forEach((product) => {
    const local = imageMap.get(product.slug);
    if (local) product.localImage = local;
  });

  return products;
}

/* ------------------------------------------------------------------ *
 * Menu: live refresh, search and filtering
 * ------------------------------------------------------------------ */

function initMenu() {
  const grid = $('[data-product-grid]');
  if (!grid) return;

  const search = $('[data-product-search]');
  const filters = $('.controls__filters');
  const countEl = $('[data-product-count]');
  const emptyEl = $('[data-grid-empty]');

  let activeCategory = 'all';
  let query = '';
  let chipsExpanded = false;

  const applyFilters = () => {
    const cards = $$('.card', grid);
    let visible = 0;

    cards.forEach((card) => {
      const categories = (card.dataset.categories ?? '').split('|');
      const haystack = card.dataset.search ?? '';

      const matchesCategory = activeCategory === 'all' || categories.includes(activeCategory);
      const matchesQuery = !query || haystack.includes(query);
      const show = matchesCategory && matchesQuery;

      card.hidden = !show;
      if (show) visible += 1;
    });

    if (countEl) {
      countEl.textContent = `Showing ${visible} of ${cards.length} item${
        cards.length === 1 ? '' : 's'
      }`;
    }
    if (emptyEl) emptyEl.hidden = visible !== 0;
  };

  const syncChips = () => {
    if (!filters) return;
    $$('.chip--extra', filters).forEach((chip) => {
      chip.hidden = !chipsExpanded;
    });
    const more = $('[data-chips-more]', filters);
    if (more) {
      more.textContent = chipsExpanded ? 'Fewer' : 'More';
      more.setAttribute('aria-expanded', String(chipsExpanded));
    }
  };

  const bindFilters = () => {
    if (!filters) return;
    $$('[data-filter]', filters).forEach((chip) => {
      chip.addEventListener('click', () => {
        activeCategory = chip.dataset.filter ?? 'all';
        $$('[data-filter]', filters).forEach((other) => {
          const isActive = other === chip;
          other.classList.toggle('is-active', isActive);
          other.setAttribute('aria-pressed', String(isActive));
        });
        applyFilters();
      });
    });
    $('[data-chips-more]', filters)?.addEventListener('click', () => {
      chipsExpanded = !chipsExpanded;
      syncChips();
    });
  };

  let timer;
  search?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = search.value.trim().toLowerCase();
      applyFilters();
    }, 140);
  });

  bindFilters();
  applyFilters();

  /**
   * Refresh from the live sheet. The markup comes from the same renderer the
   * build uses, so a refresh cannot introduce a structural difference.
   */
  (async () => {
    const products = await fetchLiveProducts();
    if (!products) return;

    const limit = Number(grid.dataset.limit || 0);
    const slice = limit > 0 ? products.slice(0, limit) : products;
    const markup = renderProductGrid(slice);

    if (markup.trim() === grid.innerHTML.trim()) return;

    grid.innerHTML = markup;

    if (filters) {
      filters.innerHTML = renderCategoryFilters(collectCategories(products));
      const stillThere = $$('[data-filter]', filters).some(
        (chip) => chip.dataset.filter === activeCategory
      );
      if (!stillThere) activeCategory = 'all';
      $$('[data-filter]', filters).forEach((chip) => {
        const isActive = chip.dataset.filter === activeCategory;
        chip.classList.toggle('is-active', isActive);
        chip.setAttribute('aria-pressed', String(isActive));
      });
      if ($('.chip--extra.is-active', filters)) chipsExpanded = true;
      syncChips();
      bindFilters();
    }

    applyFilters();
  })();
}

/* ------------------------------------------------------------------ *
 * Form validation helpers
 * ------------------------------------------------------------------ */

/**
 * Deliberately permissive UK postcode shape.
 *
 * The full BS 7666 pattern rejects a surprising number of real addresses
 * (and every address in the Crown dependencies). Since a human reads this
 * order before anything is dispatched, the cost of letting an odd-looking
 * postcode through is zero, and the cost of blocking a real customer at the
 * last step of checkout is an abandoned order. So this only catches obvious
 * nonsense and typos.
 */
const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

/** Likewise permissive: digits, spaces and the usual punctuation, 9–15 digits. */
const PHONE = /^[+()\s.-]*(?:\d[()\s.-]*){9,15}$/;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function setFieldError(form, name, hasError) {
  const input = form.elements.namedItem(name);
  const field = input?.closest('.field');
  if (!field) return;
  field.classList.toggle('has-error', hasError);
  input.setAttribute('aria-invalid', String(hasError));
}

/**
 * Validate a form against a rule map.
 * @returns {{values: Record<string,string>, firstInvalid: HTMLElement|null}}
 */
function validate(form, rules) {
  const data = new FormData(form);
  const values = {};
  for (const [key, value] of data.entries()) values[key] = String(value ?? '').trim();

  let firstInvalid = null;

  Object.entries(rules).forEach(([name, check]) => {
    const invalid = !check(values[name] ?? '');
    setFieldError(form, name, invalid);
    if (invalid && !firstInvalid) firstInvalid = form.elements.namedItem(name);
  });

  return { values, firstInvalid };
}

/** Clear a field's error as soon as the visitor starts correcting it. */
function clearErrorsOnInput(form) {
  form.addEventListener('input', (event) => {
    const field = event.target.closest?.('.field.has-error');
    if (!field) return;
    field.classList.remove('has-error');
    event.target.setAttribute('aria-invalid', 'false');
  });
}

/* ------------------------------------------------------------------ *
 * Checkout
 * ------------------------------------------------------------------ */

function initCheckout() {
  const main = $('[data-checkout-main]');
  const empty = $('[data-checkout-empty]');
  const sent = $('[data-checkout-sent]');
  const form = $('[data-checkout-form]');
  if (!main || !form) return;

  const linesEl = $('[data-order-lines]');
  const subtotalEl = $('[data-order-subtotal]');
  const noticeEl = $('[data-checkout-notice]');
  const errorEl = $('[data-form-error]');

  let handedOff = false;

  const showState = (state) => {
    main.hidden = state !== 'form';
    if (empty) empty.hidden = state !== 'empty';
    if (sent) sent.hidden = state !== 'sent';
  };

  const renderLines = (lines) => {
    if (!linesEl) return;
    linesEl.innerHTML = lines
      .map(
        (line) => `<li class="order-line" data-slug="${escapeHtml(line.slug)}">
        <div class="order-line__main">
          <p class="order-line__name">${escapeHtml(line.name)}</p>
          <div class="qty qty--sm" data-qty>
            <button type="button" class="qty__btn" data-qty-down
                    aria-label="Fewer ${escapeHtml(line.name)}">&minus;</button>
            <input class="qty__input" type="number" inputmode="numeric" min="1" max="99" step="1"
                   value="${line.qty}" aria-label="Quantity of ${escapeHtml(line.name)}"
                   data-qty-input data-cart-qty>
            <button type="button" class="qty__btn" data-qty-up
                    aria-label="More ${escapeHtml(line.name)}">+</button>
          </div>
        </div>
        <p class="order-line__total">${escapeHtml(formatGbp(line.pence * line.qty))}</p>
      </li>`
      )
      .join('');
  };

  cart.subscribe((lines) => {
    // Once the order has been handed to WhatsApp we stop reacting to the cart
    // being cleared, otherwise the confirmation would flip to the empty state.
    if (handedOff) return;

    if (!lines.length) {
      showState('empty');
      return;
    }

    showState('form');

    const active = document.activeElement;
    const activeSlug = active?.closest?.('[data-slug]')?.dataset.slug;
    const wasQtyInput = active?.hasAttribute?.('data-cart-qty');

    renderLines(lines);
    if (subtotalEl) subtotalEl.textContent = formatGbp(cart.subtotal());

    if (wasQtyInput && activeSlug) {
      const restored = $(`[data-slug="${CSS.escape(activeSlug)}"] [data-cart-qty]`, linesEl);
      restored?.focus();
      restored?.select?.();
    }
  });

  bindSteppers(linesEl, (input) => {
    const slug = input.closest('[data-slug]')?.dataset.slug;
    if (slug) cart.setQty(slug, input.value);
  });

  // Re-validate the basket against live prices before the customer commits.
  (async () => {
    const products = await fetchLiveProducts();
    if (!products || handedOff) return;

    const { repriced, removed } = cart.reconcile(products);
    if (!noticeEl || (!repriced.length && !removed.length)) return;

    const messages = [];
    repriced.forEach(({ name, from, to }) => {
      messages.push(
        `<li>${escapeHtml(name)} is now ${escapeHtml(formatGbp(to))} (was ${escapeHtml(
          formatGbp(from)
        )}).</li>`
      );
    });
    removed.forEach((name) => {
      messages.push(`<li>${escapeHtml(name)} is no longer available and has been removed.</li>`);
    });

    noticeEl.innerHTML = `<p><strong>Your basket has been updated since you last looked.</strong></p>
      <ul>${messages.join('')}</ul>`;
    noticeEl.hidden = false;
  })();

  clearErrorsOnInput(form);

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    if (cart.isEmpty()) {
      showState('empty');
      return;
    }

    const { values, firstInvalid } = validate(form, {
      name: (v) => v.length > 0,
      phone: (v) => PHONE.test(v),
      address1: (v) => v.length > 0,
      city: (v) => v.length > 0,
      postcode: (v) => UK_POSTCODE.test(v),
      // Optional, but must look like an address if given at all.
      email: (v) => v === '' || EMAIL.test(v),
    });

    if (firstInvalid) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = 'Please check the highlighted fields before sending.';
      }
      firstInvalid.focus();
      firstInvalid.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    if (errorEl) errorEl.hidden = true;

    const reference = orderReference();
    const { url, message } = buildOrderLink({
      lines: cart.items(),
      subtotal: cart.subtotal(),
      details: values,
      reference,
    });

    // Opened before clearing the basket: if the pop-up is blocked the customer
    // still has their order, and the confirmation panel offers the link again.
    window.open(url, '_blank', 'noopener');

    handedOff = true;
    cart.clear();

    if (sent) {
      $('[data-sent-reference]', sent).textContent = reference;
      $('[data-sent-link]', sent).href = url;
      $('[data-sent-message]', sent).textContent = message;
      showState('sent');
      sent.scrollIntoView({ block: 'start', behavior: 'smooth' });
      $('[data-sent-link]', sent).focus();
    }
  });

  // Copy-to-clipboard fallback for when WhatsApp does not open.
  $('[data-copy-order]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const text = $('[data-sent-message]')?.textContent ?? '';
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied \u2713';
    } catch {
      // Clipboard API needs a secure context and permission. Falling back to
      // selecting the text lets the customer copy it manually.
      const pre = $('[data-sent-message]');
      const details = pre?.closest('details');
      if (details) details.open = true;
      const range = document.createRange();
      range.selectNodeContents(pre);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = 'Selected — press Cmd/Ctrl+C';
    }

    setTimeout(() => {
      button.textContent = 'Copy the order text';
    }, 2500);
  });
}

/* ------------------------------------------------------------------ *
 * Wholesale enquiry form
 * ------------------------------------------------------------------ */

function initEnquiryForm() {
  const form = $('[data-enquiry-form]');
  if (!form) return;

  const errorEl = $('[data-form-error]', form);
  clearErrorsOnInput(form);

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    const { values, firstInvalid } = validate(form, {
      name: (v) => v.length > 0,
      contact: (v) => v.length > 0,
      details: (v) => v.length > 0,
    });

    if (firstInvalid) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = 'Please complete the highlighted fields before sending.';
      }
      firstInvalid.focus();
      return;
    }

    if (errorEl) errorEl.hidden = true;

    const lines = ['*WHOLESALE ENQUIRY*', '', `Name: ${values.name}`];
    if (values.business) lines.push(`Business: ${values.business}`);
    lines.push(`Contact: ${values.contact}`);
    if (values.when) lines.push(`Needed: ${values.when}`);
    lines.push('', 'Details:', values.details);
    lines.push('', 'Please come back to me with trade pricing and a lead time.');

    window.open(whatsappUrl(lines.join('\n')), '_blank', 'noopener');
  });
}

/* ------------------------------------------------------------------ *
 * Reveal on scroll
 * ------------------------------------------------------------------ */

function initReveal() {
  const targets = $$('.section, .hero__inner');
  if (!targets.length || !('IntersectionObserver' in window)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.05 }
  );

  targets.forEach((target) => {
    target.setAttribute('data-reveal', '');
    observer.observe(target);
  });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

function boot() {
  [
    initHeader,
    initNav,
    initReveal,
    initCartBadge,
    initCartDrawer,
    initAddToCart,
    initMenu,
    initCheckout,
    initEnquiryForm,
  ].forEach((fn) => {
    try {
      fn();
    } catch (error) {
      // One broken enhancement must not take down the rest of the page.
      console.error(`[defeast] ${fn.name} failed`, error);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
