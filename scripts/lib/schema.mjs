/**
 * JSON-LD structured data.
 *
 * Every node here must describe something a visitor can actually see on the
 * page. Marking up claims the page does not make is what earns a manual
 * action from Google, so the FAQ nodes are generated from the same `faqs`
 * array the About page renders, and the product nodes from the same sheet
 * data the menu renders.
 */

import { site, contact, address, hours, hygiene, SITE_URL } from './config.mjs';
import { imageSrc } from '../../assets/js/lib/sheets.js';

/** Absolute URL from a site-root-relative path. */
const absolute = (path) => (/^https?:/.test(path) ? path : `${SITE_URL}${path}`);

/**
 * The business itself.
 *
 * `FoodEstablishment` is the closest schema.org type: Defeast cooks and sells
 * food. `additionalType` points at FoodIndustrialPlant too, since production
 * and wholesale are a real part of what they do.
 */
export function businessNode() {
  return {
    '@type': ['FoodEstablishment', 'LocalBusiness'],
    '@id': `${SITE_URL}/#business`,
    name: site.fullName,
    legalName: site.legalName,
    url: SITE_URL,
    description: site.description,
    foundingDate: site.founded,
    image: absolute('/assets/img/og-image.jpg'),
    logo: {
      '@type': 'ImageObject',
      url: absolute('/assets/img/logo.png'),
    },
    telephone: contact.phoneHref,
    email: contact.email,
    priceRange: '££',
    currenciesAccepted: site.currency,
    servesCuisine: ['African', 'West African', 'Nigerian'],
    address: {
      '@type': 'PostalAddress',
      streetAddress: address.street,
      addressLocality: address.locality,
      addressRegion: address.region,
      postalCode: address.postcode,
      addressCountry: address.country,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: address.latitude,
      longitude: address.longitude,
    },
    openingHoursSpecification: hours
      .filter((h) => h.opens && h.closes)
      .map((h) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: h.days,
        opens: h.opens,
        closes: h.closes,
      })),
    sameAs: [contact.instagramUrl, contact.facebookUrl],
    // The hygiene rating is a genuine, independently verifiable award.
    award: `${hygiene.rating}-star food hygiene rating, ${hygiene.scheme}`,
  };
}

export function websiteNode() {
  return {
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    url: SITE_URL,
    name: site.fullName,
    description: site.description,
    inLanguage: site.language,
    publisher: { '@id': `${SITE_URL}/#business` },
  };
}

/** @param {Array<{name: string, path: string}>} trail */
export function breadcrumbNode(trail) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((crumb, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: crumb.name,
      item: absolute(crumb.path),
    })),
  };
}

/**
 * The menu as an ItemList of Products.
 *
 * Only products with a real price get an `offers` node — advertising an offer
 * without a price is exactly the kind of mismatch that gets structured data
 * ignored.
 */
export function productListNode(products) {
  return {
    '@type': 'ItemList',
    '@id': `${SITE_URL}/menu#items`,
    name: `${site.fullName} menu`,
    numberOfItems: products.length,
    itemListElement: products.map((product, i) => {
      const node = {
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'Product',
          name: product.name,
          description: product.description || undefined,
          image: product.image ? absolute(imageSrc(product)) : undefined,
          sku: product.sku || undefined,
          url: `${SITE_URL}/menu#${product.slug}`,
          brand: { '@type': 'Brand', name: site.name },
        },
      };

      if (product.price?.pence !== null && product.price?.pence !== undefined) {
        node.item.offers = {
          '@type': 'Offer',
          price: (product.price.pence / 100).toFixed(2),
          priceCurrency: site.currency,
          availability: 'https://schema.org/InStock',
          seller: { '@id': `${SITE_URL}/#business` },
        };
      }

      return node;
    }),
  };
}

/** @param {Array<{question: string, answer: string}>} faqs */
export function faqNode(faqs) {
  return {
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: { '@type': 'Answer', text: faq.answer },
    })),
  };
}

/**
 * Serialise nodes into a single @graph document.
 * `</script` is escaped so a value containing it cannot break out of the
 * surrounding script tag.
 */
export function renderJsonLd(nodes) {
  const graph = { '@context': 'https://schema.org', '@graph': nodes.filter(Boolean) };
  return JSON.stringify(graph, null, 2).replace(/<\/(script)/gi, '<\\/$1');
}
