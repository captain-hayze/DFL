/**
 * Static site build.
 *
 *   1. Fetch the public products sheet as CSV.
 *   2. Normalise it, cache product images locally, and write `data/products.json`.
 *   3. Render `src/*.html` — resolving partials, tokens and injected markup.
 *   4. Copy assets and emit `sitemap.xml`, `robots.txt`, the manifest and `_redirects`.
 *
 * The menu is baked into the HTML so crawlers and no-JS visitors see real
 * products. The browser then re-fetches the same sheet to stay current between
 * deploys (see `assets/js/app.js`).
 *
 * If the sheet fetch fails the build falls back to the last committed JSON
 * rather than shipping an empty shop.
 */

import { readFile, writeFile, mkdir, rm, cp, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  site,
  contact,
  address,
  hours,
  hygiene,
  services,
  steps,
  faqs,
  pages,
  SITE_URL,
  WHATSAPP_NUMBER,
  SHEET_URLS,
} from './lib/config.mjs';

import {
  parseCsvToObjects,
  normalizeProducts,
  collectCategories,
  renderProductGrid,
  renderCategoryFilters,
  whatsappUrl,
  escapeHtml,
  formatGbp,
} from '../assets/js/lib/sheets.js';

import { cacheProductImages } from './lib/images.mjs';

import {
  businessNode,
  websiteNode,
  breadcrumbNode,
  productListNode,
  faqNode,
  renderJsonLd,
} from './lib/schema.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const partialsDir = path.join(srcDir, 'partials');
const assetsDir = path.join(root, 'assets');
const dataDir = path.join(root, 'data');
const distDir = path.join(root, 'dist');
const productImageDir = path.join(assetsDir, 'img', 'products');

const log = (...args) => console.log('[build]', ...args);
const warn = (...args) => console.warn('[build]', ...args);

/** `--refresh-images` forces a re-download even when a cached copy exists. */
const REFRESH_IMAGES = process.argv.includes('--refresh-images');

/* ------------------------------------------------------------------ *
 * Data acquisition
 * ------------------------------------------------------------------ */

/**
 * Fetch the products sheet, falling back to the previously committed JSON.
 * @returns {Promise<Array>}
 */
async function loadProducts() {
  const cachePath = path.join(dataDir, 'products.json');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const response = await fetch(SHEET_URLS.products, {
      signal: controller.signal,
      headers: { 'User-Agent': 'defeast-build' },
    });
    clearTimeout(timeout);

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const rows = normalizeProducts(parseCsvToObjects(await response.text()));
    if (rows.length === 0) throw new Error('sheet returned no usable rows');

    log(`products: fetched ${rows.length} row(s) from the sheet`);
    return rows;
  } catch (error) {
    warn(`products: live fetch failed (${error.message})`);

    if (existsSync(cachePath)) {
      const cached = JSON.parse(await readFile(cachePath, 'utf8'));
      warn(`products: using ${cached.length} cached row(s) from data/products.json`);
      return cached;
    }

    warn('products: no cached data available, rendering empty state');
    return [];
  }
}

/* ------------------------------------------------------------------ *
 * Templating
 * ------------------------------------------------------------------ */

/** Load every `src/partials/*.html` keyed by basename. */
async function loadPartials() {
  const partials = new Map();
  if (!existsSync(partialsDir)) return partials;

  for (const file of await readdir(partialsDir)) {
    if (!file.endsWith('.html')) continue;
    partials.set(
      path.basename(file, '.html'),
      await readFile(path.join(partialsDir, file), 'utf8')
    );
  }
  return partials;
}

/**
 * Resolve `<!-- @include:name -->` markers, recursively so partials may nest.
 * A missing partial is a hard error — silently emitting nothing would ship a
 * page with a hole in it.
 */
function applyIncludes(html, partials, depth = 0) {
  if (depth > 10) throw new Error('partial include depth exceeded (cycle?)');

  return html.replace(/<!--\s*@include:([\w-]+)\s*-->/g, (_, name) => {
    if (!partials.has(name)) throw new Error(`unknown partial "${name}"`);
    return applyIncludes(partials.get(name), partials, depth + 1);
  });
}

/**
 * Replace `{{token}}` placeholders.
 * Unresolved tokens throw so a typo cannot reach production as literal text.
 */
function applyTokens(html, tokens, file) {
  return html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key) => {
    if (!(key in tokens)) throw new Error(`unknown token "${key}" in ${file}`);
    return tokens[key];
  });
}

/* ------------------------------------------------------------------ *
 * Shared markup fragments
 * ------------------------------------------------------------------ */

/** Opening-hours rows, shared by the footer and contact page. */
function renderHours() {
  return hours
    .map(
      (h) =>
        `<div class="hours__row"><dt>${escapeHtml(h.label)}</dt><dd>${escapeHtml(h.time)}</dd></div>`
    )
    .join('\n');
}

/** Full service sections for the About page. */
function renderServices() {
  return services
    .map(
      (service, index) => `<article class="service" id="${escapeHtml(service.id)}">
  <p class="service__index">${String(index + 1).padStart(2, '0')}</p>
  <div class="service__content">
    <h3 class="service__name">${escapeHtml(service.name)}</h3>
    <p class="service__summary">${escapeHtml(service.summary)}</p>
    <ul class="service__points">
      ${service.points.map((p) => `<li>${escapeHtml(p)}</li>`).join('\n      ')}
    </ul>
  </div>
</article>`
    )
    .join('\n');
}

/** The numbered "how ordering works" steps on the home page. */
function renderSteps() {
  return steps
    .map(
      (step, index) => `<li class="step">
  <p class="step__num">${String(index + 1).padStart(2, '0')}</p>
  <h3 class="step__title">${escapeHtml(step.title)}</h3>
  <p class="step__body">${escapeHtml(step.body)}</p>
</li>`
    )
    .join('\n');
}

/** FAQ accordion, mirrored by the FAQPage JSON-LD node. */
function renderFaqs() {
  return faqs
    .map(
      (faq) => `<details class="faq">
  <summary class="faq__q">${escapeHtml(faq.question)}</summary>
  <div class="faq__a"><p>${escapeHtml(faq.answer)}</p></div>
</details>`
    )
    .join('\n');
}

/* ------------------------------------------------------------------ *
 * Output files
 * ------------------------------------------------------------------ */

function renderSitemap(lastmod) {
  const urls = pages
    .filter((page) => !page.noindex)
    .map(
      (page) => `  <url>
    <loc>${SITE_URL}${page.path}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function renderRobots() {
  const disallowed = pages
    .filter((page) => page.noindex)
    .map((page) => `Disallow: ${page.path}`)
    .join('\n');

  return `User-agent: *
Allow: /
${disallowed}

Sitemap: ${SITE_URL}/sitemap.xml
`;
}

/** PWA manifest — also what Android uses for the add-to-home-screen icon. */
function renderManifest() {
  return `${JSON.stringify(
    {
      name: site.fullName,
      short_name: site.name,
      description: site.description,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#fff8ee',
      theme_color: '#b21b1b',
      lang: site.language,
      icons: [
        { src: '/assets/img/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        { src: '/assets/img/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      ],
    },
    null,
    2
  )}\n`;
}

/**
 * Netlify/Vercel-style rewrites so /menu resolves to /menu.html.
 * Harmless on hosts that ignore the file.
 */
function renderRedirects() {
  return pages
    .filter((page) => page.path !== '/')
    .map((page) => `${page.path}   /${page.file}   200`)
    .join('\n')
    .concat('\n/*   /404.html   404\n');
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

async function build() {
  await mkdir(dataDir, { recursive: true });

  const products = await loadProducts();

  // Pull product photography local before rendering, so the markup can point
  // at the cached copies.
  if (products.length) {
    const stats = await cacheProductImages(products, {
      dir: productImageDir,
      publicPath: '/assets/img/products',
      refresh: REFRESH_IMAGES,
      log,
    });
    log(
      `images: ${stats.downloaded} downloaded, ${stats.cached} already cached, ${stats.failed} failed`
    );
  }

  // Written after image caching so `localImage` is persisted for the browser.
  await writeFile(
    path.join(dataDir, 'products.json'),
    `${JSON.stringify(products, null, 2)}\n`,
    'utf8'
  );

  const categories = collectCategories(products);
  const now = new Date();
  const lastmod = now.toISOString().slice(0, 10);

  const partials = await loadPartials();

  const priced = products.filter((p) => p.price?.pence !== null && p.price?.pence !== undefined);
  const cheapest = priced.length ? Math.min(...priced.map((p) => p.price.pence)) : null;

  // Tokens available to every template.
  const base = {
    siteName: escapeHtml(site.name),
    siteFullName: escapeHtml(site.fullName),
    siteUrl: SITE_URL,
    siteTagline: escapeHtml(site.tagline),
    siteDescription: escapeHtml(site.description),
    language: site.language,
    locale: site.locale,

    whatsappNumber: WHATSAPP_NUMBER,
    whatsappGeneral: escapeHtml(
      whatsappUrl('Hello Defeast, I would like to make an enquiry.')
    ),
    whatsappOrder: escapeHtml(
      whatsappUrl('Hello Defeast, I would like to place an order.')
    ),
    whatsappWholesale: escapeHtml(
      whatsappUrl('Hello Defeast, I would like to enquire about wholesale and trade supply.')
    ),

    phoneDisplay: escapeHtml(contact.phoneDisplay),
    phoneHref: contact.phoneHref,
    email: escapeHtml(contact.email),
    instagram: escapeHtml(contact.instagram),
    instagramUrl: contact.instagramUrl,
    facebook: escapeHtml(contact.facebook),
    facebookUrl: contact.facebookUrl,

    addressStreet: escapeHtml(address.street),
    addressLocality: escapeHtml(address.locality),
    addressRegion: escapeHtml(address.region),
    addressPostcode: escapeHtml(address.postcode),
    addressFull: escapeHtml(
      `${address.street}, ${address.locality}, ${address.region} ${address.postcode}`
    ),
    mapsUrl: address.mapsUrl,
    mapsQuery: address.mapsQuery,
    latitude: String(address.latitude),
    longitude: String(address.longitude),

    hygieneRating: String(hygiene.rating),
    hygieneAuthority: escapeHtml(hygiene.authority),
    hygieneScheme: escapeHtml(hygiene.scheme),

    hoursRows: renderHours(),
    servicesFull: renderServices(),
    stepsList: renderSteps(),
    faqList: renderFaqs(),

    productGrid: renderProductGrid(products),
    productGridHome: renderProductGrid(products.slice(0, 3)),
    categoryFilters: renderCategoryFilters(categories),
    productCount: String(products.length),
    priceFrom: cheapest === null ? '' : escapeHtml(formatGbp(cheapest)),

    year: String(now.getFullYear()),
    buildDate: lastmod,
  };

  const commonNodes = [businessNode(), websiteNode()];

  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  for (const page of pages) {
    const templatePath = path.join(srcDir, page.file);
    if (!existsSync(templatePath)) {
      warn(`skipping ${page.file}: template not found`);
      continue;
    }

    const trail = [{ name: 'Home', path: '/' }];
    if (page.path !== '/') trail.push({ name: page.title.split('|')[0].trim(), path: page.path });

    const nodes = [...commonNodes, breadcrumbNode(trail)];
    if (page.file === 'menu.html') nodes.push(productListNode(products));
    if (page.file === 'about.html') nodes.push(faqNode(faqs));

    const tokens = {
      ...base,
      pageTitle: escapeHtml(page.title),
      pageDescription: escapeHtml(page.description),
      canonical: `${SITE_URL}${page.path}`,
      pageId: path.basename(page.file, '.html'),
      robots: page.noindex
        ? 'noindex, nofollow'
        : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      jsonLd: renderJsonLd(nodes),
    };

    let html = await readFile(templatePath, 'utf8');
    html = applyIncludes(html, partials);
    html = applyTokens(html, tokens, page.file);

    await writeFile(path.join(distDir, page.file), html, 'utf8');
    log(`rendered ${page.file}`);
  }

  // 404 is rendered but deliberately kept out of the sitemap.
  const notFoundPath = path.join(srcDir, '404.html');
  if (existsSync(notFoundPath)) {
    let html = await readFile(notFoundPath, 'utf8');
    html = applyIncludes(html, partials);
    html = applyTokens(
      html,
      {
        ...base,
        pageTitle: escapeHtml(`Page not found | ${site.fullName}`),
        pageDescription: escapeHtml('The page you were looking for is not available.'),
        canonical: `${SITE_URL}/404`,
        pageId: '404',
        robots: 'noindex, follow',
        jsonLd: renderJsonLd(commonNodes),
      },
      '404.html'
    );
    await writeFile(path.join(distDir, '404.html'), html, 'utf8');
    log('rendered 404.html');
  }

  await cp(assetsDir, path.join(distDir, 'assets'), { recursive: true });
  await cp(dataDir, path.join(distDir, 'data'), { recursive: true });

  await writeFile(path.join(distDir, 'sitemap.xml'), renderSitemap(lastmod), 'utf8');
  await writeFile(path.join(distDir, 'robots.txt'), renderRobots(), 'utf8');
  await writeFile(path.join(distDir, 'site.webmanifest'), renderManifest(), 'utf8');
  await writeFile(path.join(distDir, '_redirects'), renderRedirects(), 'utf8');
  await writeFile(path.join(distDir, 'CNAME'), `${site.domain}\n`, 'utf8');

  log(`done — ${products.length} product(s) → dist/`);
}

build().catch((error) => {
  console.error('[build] failed:', error);
  process.exitCode = 1;
});
