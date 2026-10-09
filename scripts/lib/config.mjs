/**
 * Build-time configuration: business details, page metadata and copy.
 *
 * Values the browser also needs (WhatsApp number, sheet URLs, header aliases)
 * live in `assets/js/lib/site.js` and are re-exported here so there is exactly
 * one definition of each.
 */

export {
  SITE_URL,
  WHATSAPP_NUMBER,
  SHEET_IDS,
  SHEET_URLS,
  PRODUCT_HEADERS,
} from '../../assets/js/lib/site.js';

export const site = {
  name: 'Defeast',
  fullName: 'Defeast Authentic African Foods',
  legalName: 'Defeast Authentic African Foods',
  domain: 'defeast.co.uk',
  url: 'https://defeast.co.uk',
  tagline: 'Authentic African food, made in Lancashire',
  description:
    'Defeast Authentic African Foods makes meat pies, chicken pies and West African spice blends in Lancashire. Rated 5 out of 5 by the Food Standards Agency. Order online for delivery across the UK.',
  founded: '2021',
  currency: 'GBP',
  locale: 'en_GB',
  language: 'en-GB',
};

/**
 * Food hygiene rating. Worth surfacing prominently rather than burying in a
 * footer — for a food manufacturer selling online it is the single strongest
 * trust signal available, and it is independently verifiable.
 */
export const hygiene = {
  rating: 5,
  authority: 'South Ribble Borough Council',
  scheme: 'Food Standards Agency Food Hygiene Rating Scheme',
};

export const contact = {
  phoneDisplay: '+44 7984 169309',
  phoneHref: '+447984169309',
  email: 'orders@defeast.co.uk',
  instagram: 'defeastfoods',
  instagramUrl: 'https://instagram.com/defeastfoods',
  facebook: 'defeastfoods',
  facebookUrl: 'https://facebook.com/defeastfoods',
};

export const address = {
  street: '21 Methuen Drive',
  locality: 'Houghton',
  region: 'Lancashire',
  postcode: 'PR5 0JL',
  country: 'GB',
  countryName: 'United Kingdom',
  // Approximate centroid for the PR5 postcode district — precise enough for
  // geo meta tags, and we are not pretending to a surveyed location.
  latitude: 53.724,
  longitude: -2.65,
  mapsQuery: '21+Methuen+Drive,+Houghton,+PR5+0JL',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=21+Methuen+Drive+Houghton+PR5+0JL',
};

export const hours = [
  {
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    opens: '09:00',
    closes: '18:00',
    label: 'Monday – Friday',
    time: '9am – 6pm',
  },
  { days: ['Saturday'], opens: '10:00', closes: '16:00', label: 'Saturday', time: '10am – 4pm' },
  { days: ['Sunday'], opens: null, closes: null, label: 'Sunday', time: 'Closed' },
];

export const pages = [
  {
    file: 'index.html',
    path: '/',
    title: 'Defeast Authentic African Foods | Meat Pies, Chicken Pies & Suya Spice',
    description:
      'Handmade African meat pies, chicken pies and West African spice blends, baked in Lancashire and delivered across the UK. Rated 5 out of 5 for food hygiene.',
    priority: '1.0',
    changefreq: 'weekly',
  },
  {
    file: 'menu.html',
    path: '/menu',
    title: 'Menu | Pies & Spice Blends | Defeast Authentic African Foods',
    description:
      'Browse the full Defeast menu — 2-in-1 and 5-in-1 meat and chicken pies, Jitos suya spice and pepper soup spice. Add to your basket and order in a couple of taps.',
    priority: '0.9',
    changefreq: 'daily',
  },
  {
    file: 'about.html',
    path: '/about',
    title: 'About Us & Our 5-Star Hygiene Rating | Defeast Authentic African Foods',
    description:
      'Who we are, how we cook, and what our 5-star Food Standards Agency hygiene rating means. Wholesale and trade supply across the North West and beyond.',
    priority: '0.8',
    changefreq: 'monthly',
  },
  {
    file: 'contact.html',
    path: '/contact',
    title: 'Contact & Wholesale Enquiries | Defeast Authentic African Foods',
    description:
      'Get in touch with Defeast Authentic African Foods in Houghton, Lancashire. WhatsApp us for orders, or send a wholesale and trade supply enquiry.',
    priority: '0.7',
    changefreq: 'monthly',
  },
  {
    file: 'checkout.html',
    path: '/checkout',
    title: 'Checkout | Defeast Authentic African Foods',
    description: 'Review your basket and send your order to Defeast on WhatsApp.',
    priority: '0.3',
    changefreq: 'monthly',
    // A checkout page has nothing for a search engine to index, and indexing it
    // would strand people on an empty basket from a search result.
    noindex: true,
  },
];

/**
 * Frequently asked questions. Rendered as an accordion on the About page and
 * mirrored into FAQPage structured data, so the two can never disagree.
 */
export const faqs = [
  {
    question: 'How do I place an order?',
    answer:
      'Add what you want from the menu to your basket, then go to checkout and fill in your delivery details. That builds your order into a WhatsApp message which you send to us with one tap. We reply to confirm availability, the delivery charge and how to pay.',
  },
  {
    question: 'Why does the order go through WhatsApp rather than card payment?',
    answer:
      'Because almost every order needs a short conversation anyway — delivery timing, how many you actually want, whether you would rather collect. Doing that on WhatsApp is faster than a card form plus three emails, and it means you are talking to the person who bakes the pies rather than a support queue.',
  },
  {
    question: 'How much is delivery?',
    answer:
      'It depends on where you are and how much you order, so we confirm it on WhatsApp before you pay anything. We would rather quote you honestly than bake an inflated flat rate into every price.',
  },
  {
    question: 'What does the 5-star hygiene rating mean?',
    answer:
      'It is the top rating in the Food Standards Agency scheme and it means an environmental health officer inspected our premises and found hygiene standards to be very good. It covers how food is handled, the condition of the building, and how we manage food safety. It is a public record you can look up yourself on the FSA website.',
  },
  {
    question: 'Do the pies arrive frozen or ready to eat?',
    answer:
      'They arrive baked and ready. They keep for three days in the fridge and freeze well for up to three months. To reheat from frozen, twenty minutes at 180°C brings the pastry back properly — a microwave will heat them through but you lose the crust, which rather defeats the point.',
  },
  {
    question: 'Do you supply shops, restaurants and events?',
    answer:
      'Yes. We do regular wholesale runs for shops and caterers, and one-off batches for weddings, naming ceremonies and office events. Tell us rough numbers and a date on the contact page and we will come back with pricing.',
  },
  {
    question: 'Do you deliver outside Lancashire?',
    answer:
      'Yes, we send orders across the UK. Local deliveries around Preston and the North West are the quickest and cheapest; anywhere else goes by courier and we will quote you the cost before you commit.',
  },
  {
    question: 'What is in the spice blends?',
    answer:
      'The Jitos suya spice is a groundnut base with chilli, ginger and the blend of dried spices used across northern Nigeria. The pepper soup spice is a West African mix built on calabash nutmeg, uziza and grains of selim. Both are ground in small batches. If you have an allergy, message us before ordering and we will give you the full ingredient list.',
  },
];

/** What we do, reused on the home page, About page and in structured data. */
export const services = [
  {
    id: 'kitchen',
    name: 'The pies',
    summary:
      'Meat and chicken pies made the way they are made at home — proper seasoned filling, pastry with some substance to it. Sold in 2-in-1 packs for a lunch and 5-in-1 packs for a household.',
    points: [
      'Baked in small batches, not bought in and reheated',
      '2-in-1 packs for one or two people',
      '5-in-1 packs for a family or a freezer',
      'Keeps three days chilled, three months frozen',
    ],
  },
  {
    id: 'spice',
    name: 'The spice blends',
    summary:
      'Our Jitos range: suya spice for grilling and pepper soup spice for broths. Ground in small batches so they still smell of something when they reach you.',
    points: [
      'Suya spice — groundnut, chilli and northern Nigerian dried spices',
      'Pepper soup spice — calabash nutmeg, uziza and grains of selim',
      'No bulking agents and no anti-caking filler',
      'Full ingredient list on request for allergies',
    ],
  },
  {
    id: 'wholesale',
    name: 'Wholesale & events',
    summary:
      'Regular supply for shops and caterers, and one-off batches for weddings, naming ceremonies and office catering across the North West.',
    points: [
      'Standing weekly or fortnightly orders',
      'Event batches with an agreed delivery slot',
      'Trade pricing by volume',
      'Full allergen and traceability paperwork',
    ],
  },
];

/** The three steps shown on the home page, so ordering holds no surprises. */
export const steps = [
  {
    title: 'Fill your basket',
    body: 'Pick what you want from the menu and set the quantity. The basket keeps itself, so you can leave and come back without losing it.',
  },
  {
    title: 'Tell us where it goes',
    body: 'At checkout you give us a delivery address, a phone number and anything else we should know — a buzzer code, a date you need it by, an allergy.',
  },
  {
    title: 'Send it on WhatsApp',
    body: 'One tap sends the whole order to us as a message. We reply with the delivery charge and how to pay, usually within the hour.',
  },
];
