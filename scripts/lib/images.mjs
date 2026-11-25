/**
 * Build-time product image cache.
 *
 * Google Drive is fine as a place for the shop owner to keep photographs, but
 * it is a poor image CDN: every request is a redirect chain, it rate-limits,
 * it sets no useful cache headers, and a sharing change silently breaks every
 * picture on the site. So the build downloads each image once and serves a
 * local copy instead.
 *
 * The cache lives in `assets/img/products/` and is intended to be committed.
 * That means a build with no network — or with the sheet temporarily
 * un-shared — still produces a complete site.
 */

import { writeFile, mkdir, readdir, unlink, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

import { directImageUrl } from '../../assets/js/lib/sheets.js';

const run = promisify(execFile);

const TIMEOUT_MS = 20_000;

/**
 * Product photographs come off Drive at ~1500px and over a megabyte each,
 * which is far more than the largest card ever renders. Anything above this
 * is wasted bandwidth on a mobile connection.
 */
const MAX_EDGE_PX = 900;

/** JPEG quality used when a photographic PNG is worth transcoding. */
const JPEG_QUALITY = 82;

/** Map a response content-type to a file extension we are happy to serve. */
const EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
};

/**
 * Sniff the real image type from magic bytes.
 *
 * Drive sometimes answers with `application/octet-stream`, and an error page
 * arrives as `text/html` with a 200 status. Trusting the header alone would
 * write an HTML document to `suya.png` and leave a broken image on the site,
 * so the bytes get the final say.
 *
 * @param {Buffer} buffer
 * @returns {string|null} extension, or null if this is not an image
 */
function sniffExtension(buffer) {
  if (buffer.length < 12) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return '.png';
  if (buffer.subarray(0, 6).toString('latin1').startsWith('GIF8')) return '.gif';
  if (
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return '.webp';
  if (buffer.subarray(4, 12).toString('latin1').startsWith('ftypavif')) return '.avif';

  return null;
}

/**
 * Download one image.
 * @returns {{buffer: Buffer, ext: string}|null} null on any failure
 */
async function download(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'defeast-build' },
      redirect: 'follow',
    });
    if (!response.ok) return null;

    const buffer = Buffer.from(await response.arrayBuffer());

    // Trust the bytes over the header, then fall back to the header.
    const ext =
      sniffExtension(buffer) ??
      EXTENSIONS[(response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()];

    if (!ext) return null;
    return { buffer, ext };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Resize and, where worthwhile, re-encode a cached image. Best-effort.
 *
 * Uses macOS `sips` because it needs no dependencies, and simply does nothing
 * anywhere else — a large-but-correct image is an acceptable outcome, a failed
 * build is not. The cache is committed, so in practice this runs once on the
 * maintainer's machine and CI just reuses the result.
 *
 * Product photography arrives as 1500px PNG: the wrong format for a
 * photograph, and several times larger than the JPEG equivalent. PNG is only
 * dropped when the JPEG actually comes out smaller, which leaves flat-colour
 * or transparent artwork alone.
 *
 * @param {string} dir      Directory holding the cached file.
 * @param {string} filename Current filename within `dir`.
 * @returns {Promise<{filename: string, size: number}|null>} null if untouched.
 */
async function optimise(dir, filename) {
  if (process.platform !== 'darwin') return null;

  const ext = path.extname(filename);
  if (ext === '.gif' || ext === '.avif') return null; // animation / unsupported

  const file = path.join(dir, filename);

  try {
    await run('sips', ['-Z', String(MAX_EDGE_PX), file], { timeout: TIMEOUT_MS });
    const size = (await stat(file)).size;

    if (ext === '.png') {
      const candidate = `${path.basename(filename, ext)}.jpg`;
      const candidatePath = path.join(dir, candidate);

      await run(
        'sips',
        ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(JPEG_QUALITY), file, '--out', candidatePath],
        { timeout: TIMEOUT_MS }
      );

      const jpegSize = (await stat(candidatePath)).size;
      if (jpegSize < size) {
        await unlink(file).catch(() => {});
        return { filename: candidate, size: jpegSize };
      }

      await unlink(candidatePath).catch(() => {});
    }

    return { filename, size };
  } catch {
    return null;
  }
}

/**
 * Log suffix describing a format change, e.g. ", png → jpg".
 * Empty when optimisation kept the original format.
 */
function extNote(originalExt, filename) {
  const finalExt = path.extname(filename);
  return originalExt === finalExt ? '' : `, ${originalExt.slice(1)} → ${finalExt.slice(1)}`;
}

/**
 * Ensure every product has a locally cached image, and annotate it with the
 * public path to that copy.
 *
 * Products are mutated in place with a `localImage` field. A product whose
 * download fails keeps only its remote URL, so the card renderer falls back to
 * Drive rather than showing nothing.
 *
 * @param {Array<{slug: string, image: string, localImage?: string}>} products
 * @param {object} options
 * @param {string} options.dir        Absolute path to `assets/img/products`.
 * @param {string} options.publicPath Public prefix, e.g. `/assets/img/products`.
 * @param {boolean} [options.refresh] Re-download even if a copy exists.
 * @param {(msg: string) => void} [options.log]
 * @returns {Promise<{cached: number, downloaded: number, failed: number}>}
 */
export async function cacheProductImages(products, { dir, publicPath, refresh = false, log = () => {} }) {
  await mkdir(dir, { recursive: true });

  // Index what is already on disk by slug, so a cached `.png` is found even
  // though we do not know the extension until we look.
  const existing = new Map();
  for (const file of await readdir(dir).catch(() => [])) {
    const ext = path.extname(file);
    if (!Object.values(EXTENSIONS).includes(ext)) continue;
    existing.set(path.basename(file, ext), file);
  }

  const stats = { cached: 0, downloaded: 0, failed: 0 };
  const keep = new Set();

  // Sequential rather than parallel: Drive throttles aggressive clients, and a
  // handful of images is not worth the risk of being rate-limited mid-build.
  for (const product of products) {
    const remote = directImageUrl(product.image);
    if (!remote) continue;

    const hit = existing.get(product.slug);
    if (hit && !refresh) {
      product.localImage = `${publicPath}/${hit}`;
      keep.add(hit);
      stats.cached += 1;
      continue;
    }

    const result = await download(remote);
    if (!result) {
      log(`image for "${product.slug}" could not be fetched; falling back to Drive`);
      stats.failed += 1;
      // Keep any stale copy rather than leaving the product with no image.
      if (hit) {
        product.localImage = `${publicPath}/${hit}`;
        keep.add(hit);
      }
      continue;
    }

    let filename = `${product.slug}${result.ext}`;
    await writeFile(path.join(dir, filename), result.buffer);

    const optimised = await optimise(dir, filename);
    if (optimised) filename = optimised.filename;

    // A product whose image changed format leaves an orphan behind.
    if (hit && hit !== filename) await unlink(path.join(dir, hit)).catch(() => {});

    product.localImage = `${publicPath}/${filename}`;
    keep.add(filename);
    stats.downloaded += 1;

    const before = (result.buffer.length / 1024).toFixed(0);
    log(
      optimised === null
        ? `cached image for "${product.slug}" (${before} KB)`
        : `cached image for "${product.slug}" (${before} KB → ${(optimised.size / 1024).toFixed(0)} KB${extNote(result.ext, filename)})`    );
  }

  // Sweep images belonging to products that have left the sheet, so the cache
  // does not grow forever. Only runs when we actually have products, so a
  // failed sheet fetch cannot wipe the cache.
  if (products.length) {
    for (const [slug, file] of existing) {
      if (keep.has(file)) continue;
      if (products.some((p) => p.slug === slug)) continue;
      await unlink(path.join(dir, file)).catch(() => {});
      log(`removed orphaned image ${file}`);
    }
  }

  return stats;
}
