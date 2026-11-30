#!/usr/bin/env node
/*
 * AAJ Structured Data for AI Search - JSON-LD checker
 * Part of the "structured-data-for-ai-search" Agent Skill.
 *
 * Checks the JSON-LD on one page against the type you say the page is:
 * Google Search Central's required and recommended properties for that type
 * (where Google documents it), schema.org's definitions (where Google does not),
 * dates and structure, and - when you supply the page's visible text - whether
 * the markup says anything the page does not show. Every finding names its source.
 *
 * USAGE
 *   node schema-check.js                 # demo
 *   node schema-check.js '<json-config>' # your own
 *   node schema-check.js --help
 *
 * CONFIG (JSON)
 *
 *   {
 *     "pageType": "software",      // software | product | organization | faq | howto | article | breadcrumb
 *                                  // | video | event | localbusiness | profile | jobposting | dataset | course | recipe
 *                                  // (aliases: saas, app, home, about, blog, post, faqpage, breadcrumblist...)
 *                                  // omit to check every node found
 *     "jsonld": { ... } | [ ... ] | "<json string>" | "<html with ld+json scripts>",
 *     "html": "<!doctype html>...",  // optional: the page HTML; ld+json AND visible text are read from it
 *     "visibleText": "...",          // optional: the page's visible text, if you have it without HTML
 *     "today": "2026-10-10"          // optional: for future-date checks (default: today)
 *   }
 *
 * GENERATE - the fix step: build JSON-LD, meta tags and an llms.txt from your own facts,
 * then check what was built (against your page text, if you give it):
 *
 *   { "generate": {
 *       "pageType": "home",                  // home | software | product | article | video | event
 *                                            // | localbusiness | profile | jobposting | dataset
 *                                            // | courselist | recipe | other
 *       "url": "https://example.com/",       // the page's full address (required)
 *       "title": "...", "description": "...", "image": "https://...", "siteName": "...",
 *       "organization": { "name", "url", "logo", "description", "sameAs": [] },        // home
 *       "software": { "name", "description", "applicationCategory", "operatingSystem",
 *                     "price", "priceCurrency", "ratingValue", "ratingCount" },        // software
 *       "product": { "name", "description", "image", "brand", "sku", "price",
 *                    "priceCurrency", "availability", "ratingValue", "ratingCount" }, // product
 *       "article": { "headline", "authorName", "authorUrl", "authorType", "datePublished",
 *                    "dateModified", "image", "publisherName" },                       // article
 *       "video": { "name", "description", "thumbnailUrl", "uploadDate", "duration",
 *                  "contentUrl", "embedUrl" },                                        // video
 *       "event": { "name", "description", "startDate", "endDate", "venueName", "streetAddress",
 *                  "addressLocality", "addressRegion", "postalCode", "addressCountry",
 *                  "onlineUrl", "organizerName", "organizerUrl", "image", "price",
 *                  "priceCurrency", "offerUrl" },                                     // event
 *       "localBusiness": { "name", "businessType", "description", "telephone", "url", "image",
 *                  "priceRange", "streetAddress", "addressLocality", "addressRegion",
 *                  "postalCode", "addressCountry" },                                 // localbusiness
 *       "profile": { "name", "entityType", "jobTitle", "description", "image", "url",
 *                  "sameAs": [], "worksFor", "dateCreated", "dateModified" },          // profile
 *       "jobPosting": { "title", "description", "datePosted", "validThrough", "employmentType",
 *                  "organizationName", "organizationUrl", "organizationLogo", "remote": true|false,
 *                  "applicantCountry", "streetAddress", "addressLocality", "addressRegion",
 *                  "postalCode", "addressCountry", "salaryMin", "salaryMax", "salaryCurrency",
 *                  "salaryUnit", "identifier", "directApply": true|false },             // jobposting
 *       "dataset": { "name", "description", "url", "license", "creatorName", "creatorType",
 *                  "creatorUrl", "keywords", "isAccessibleForFree": true|false, "temporalCoverage",
 *                  "version", "identifier", "downloads": [ { "contentUrl", "encodingFormat" } ] }, // dataset
 *       "courseList": { "providerName", "providerUrl",
 *                  "courses": [ { "name", "description", "url" } ] },                  // courselist, 3+ courses
 *       "recipe": { "name", "image", "description", "authorName", "datePublished", "prepTime",
 *                  "cookTime", "totalTime", "recipeYield", "recipeCategory", "recipeCuisine",
 *                  "keywords", "calories", "ingredients": [], "instructions": [],
 *                  "ratingValue", "ratingCount" },                                    // recipe
 *       software and product also take "reviewAuthor", "reviewRating" (1-5) and "reviewBody"
 *       for one review shown on the page.
 *       "breadcrumbs": [ { "name", "url" } ],                                          // any page
 *       "llms": { "name", "summary", "details", "sections": [ { "title", "links": [ { "title", "url", "note" } ] } ] },
 *       "html": "..." | "visibleText": "..."  // optional: the page, to check the markup against
 *   }, "today": "2026-10-29" }
 *
 *   It marks up only what you enter: no rating without a value and a count, no price you didn't
 *   give. FAQ and HowTo are not generated: Google no longer shows those rich results. An online-only
 *   event gets valid markup and a note: Google shows only events with a physical location.
 *
 * LEVELS
 *   fix          the markup is broken, or says something the page does not show
 *   eligibility  valid markup, but missing a property Google requires for that rich result
 *   improve      a recommended property is missing
 *   info         context (e.g. a rich result Google no longer shows)
 *
 * Sources are the pages opened on 2026-10-10: Google Search Central structured data
 * docs (software-app, product-snippet, review-snippet, organization, article,
 * breadcrumb, sd-policies, ai-features, documentation changelog) and schema.org type
 * pages. Video, event, local business and profile page checks follow Google's docs for
 * those features, opened on 2026-11-25. Job posting, dataset, course list and recipe checks
 * follow Google's docs opened on 2026-11-30 (each last updated 2026-09-08). Generate mode adds pages opened on 2026-10-29: Google's site-names, title-link,
 * snippet and consolidate-duplicate-urls docs, ogp.me and llmstxt.org. The twitter:card
 * tag is AAJ's addition and is labelled so. Google changes these pages; re-check the
 * source URL each finding cites.
 */

// --- AAJ arg normalisation ---------------------------------------------------
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^(demo|help)$/i.test(a) ? '--' + a.toLowerCase() : a
);
// Windows shells (PowerShell, cmd) can pass a JSON payload with its quotes
// backslash-escaped, i.e. {\"a\":1}. Undo that only when the payload opens that
// way, so JSON with legitimately escaped quotes inside strings is left alone.
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^\s*[\[{]\s*\\"/.test(a) ? a.replace(/\\"/g, '"') : a
);
// -----------------------------------------------------------------------------

'use strict';

/* aaj:core:begin - the JSON-LD checking core. If a browser tool ever embeds
   this engine, copy this block verbatim and guard it byte for byte. */
function die(msg, hint) {
  const e = new Error(msg);
  e.hint = hint;
  e.isInputError = true;
  throw e;
}

const G = 'https://developers.google.com/search/docs/appearance/';
const SRC = {
  software: G + 'structured-data/software-app',
  product: G + 'structured-data/product-snippet',
  review: G + 'structured-data/review-snippet',
  organization: G + 'structured-data/organization',
  article: G + 'structured-data/article',
  breadcrumb: G + 'structured-data/breadcrumb',
  video: G + 'structured-data/video',
  event: G + 'structured-data/event',
  localBusiness: G + 'structured-data/local-business',
  profilePage: G + 'structured-data/profile-page',
  jobPosting: G + 'structured-data/job-posting',
  dataset: G + 'structured-data/dataset',
  course: G + 'structured-data/course',
  recipe: G + 'structured-data/recipe',
  carousel: G + 'structured-data/carousel',
  policies: G + 'structured-data/sd-policies',
  aiFeatures: G + 'ai-features',
  changelog: 'https://developers.google.com/search/updates',
  sSoftware: 'https://schema.org/SoftwareApplication',
  sHowTo: 'https://schema.org/HowTo',
  sHowToStep: 'https://schema.org/HowToStep',
  sWebPage: 'https://schema.org/WebPage',
  sAccepted: 'https://schema.org/acceptedAnswer',
  sArticle: 'https://schema.org/Article',
  sOrganization: 'https://schema.org/Organization',
  sBreadcrumb: 'https://schema.org/BreadcrumbList',
  sEvent: 'https://schema.org/Event',
};
// LocalBusiness and the subtypes this tool generates and recognises (schema.org has many more).
const LOCAL_TYPES = ['LocalBusiness', 'ProfessionalService', 'Store', 'Restaurant', 'Dentist', 'LegalService', 'AccountingService',
  'FinancialService', 'MedicalClinic', 'HomeAndConstructionBusiness', 'AutomotiveBusiness', 'HealthAndBeautyBusiness', 'SportsActivityLocation'];

// Page types and the schema.org @type values that satisfy them.
const KINDS = {
  software: { label: 'SoftwareApplication', types: ['SoftwareApplication', 'WebApplication', 'MobileApplication', 'VideoGame'] },
  product: { label: 'Product', types: ['Product'] },
  organization: { label: 'Organization', types: ['Organization', 'Corporation', 'OnlineBusiness'] },
  faq: { label: 'FAQPage', types: ['FAQPage'] },
  howto: { label: 'HowTo', types: ['HowTo'] },
  article: { label: 'Article', types: ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle', 'Report'] },
  breadcrumb: { label: 'BreadcrumbList', types: ['BreadcrumbList'] },
  video: { label: 'VideoObject', types: ['VideoObject'] },
  event: { label: 'Event', types: ['Event', 'BusinessEvent', 'EducationEvent', 'SocialEvent', 'ExhibitionEvent', 'Festival', 'MusicEvent', 'SportsEvent', 'TheaterEvent'] },
  localbusiness: { label: 'LocalBusiness', types: LOCAL_TYPES },
  profile: { label: 'ProfilePage', types: ['ProfilePage'] },
  jobposting: { label: 'JobPosting', types: ['JobPosting'] },
  dataset: { label: 'Dataset', types: ['Dataset'] },
  course: { label: 'Course', types: ['Course'] },
  recipe: { label: 'Recipe', types: ['Recipe'] },
};
const ALIASES = {
  software: 'software', softwareapplication: 'software', webapplication: 'software', saas: 'software', app: 'software', pricing: 'software',
  product: 'product',
  organization: 'organization', organisation: 'organization', org: 'organization', home: 'organization', homepage: 'organization', about: 'organization',
  faq: 'faq', faqpage: 'faq',
  howto: 'howto', 'how-to': 'howto', guide: 'howto',
  article: 'article', blog: 'article', blogposting: 'article', post: 'article', newsarticle: 'article',
  breadcrumb: 'breadcrumb', breadcrumbs: 'breadcrumb', breadcrumblist: 'breadcrumb',
  video: 'video', videoobject: 'video',
  event: 'event', events: 'event',
  localbusiness: 'localbusiness', 'local-business': 'localbusiness', local: 'localbusiness',
  profile: 'profile', profilepage: 'profile', 'profile-page': 'profile',
  jobposting: 'jobposting', 'job-posting': 'jobposting', job: 'jobposting', jobs: 'jobposting', careers: 'jobposting',
  dataset: 'dataset', data: 'dataset',
  course: 'course', courses: 'course', courselist: 'course', 'course-list': 'course',
  recipe: 'recipe', recipes: 'recipe',
};

// Google's job posting docs: employmentType and baseSalary.unitText values (case-sensitive).
const EMPLOYMENT = ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'TEMPORARY', 'INTERN', 'VOLUNTEER', 'PER_DIEM', 'OTHER'];
const SALARY_UNITS = ['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR'];
const isIsoDuration = (v) => /^P(?=\d|T\d)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/.test(str(v).toUpperCase());
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const has = (v) => (Array.isArray(v) ? v.length > 0 : isObj(v) ? Object.keys(v).length > 0 : str(v) !== '');
const typesOf = (n) => list(n && n['@type']).map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));
const isType = (n, kind) => typesOf(n).some((t) => KINDS[kind].types.includes(t) || (kind === 'organization' && /Organization$/.test(t)));

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' '));
}
function extractLd(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html)))) out.push(m[1]);
  return out;
}
// Lower-case, straighten quotes, keep letters and digits, collapse spaces.
function norm(s) {
  return decodeEntities(String(s).replace(/<[^>]+>/g, ' '))
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function visibleHas(textNorm, value, maxChars) {
  let v = norm(value);
  if (!v) return true;
  if (maxChars && v.length > maxChars) v = v.slice(0, maxChars).replace(/\s\S*$/, '');
  return (' ' + textNorm + ' ').includes(' ' + v + ' ');
}
function priceVisible(textNorm, price) {
  const p = Number(String(price).replace(/,/g, ''));
  if (!Number.isFinite(p)) return true;
  if (p === 0) return /\bfree\b|\b0\b/.test(textNorm);
  const whole = Math.floor(p);
  const cents = Math.round((p - whole) * 100);
  const forms = [String(whole), whole.toLocaleString('en-US').replace(/,/g, ' ')];
  if (cents) forms.unshift(`${whole} ${String(cents).padStart(2, '0')}`);
  return forms.some((f) => (' ' + textNorm + ' ').includes(' ' + f + ' '));
}
function parseIsoDate(v) {
  const s = str(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}

function collectNodes(blocks, findings) {
  const nodes = [];
  blocks.forEach((b, bi) => {
    let data = b;
    if (typeof b === 'string') {
      try { data = JSON.parse(b); }
      catch (e) {
        findings.push({ level: 'fix', id: 'parse-error', path: `block ${bi + 1}`, text: `JSON-LD block ${bi + 1} is not valid JSON (${e.message}). Search engines skip a block they cannot parse.`, source: SRC.policies });
        return;
      }
    }
    list(data).forEach((top, ti) => {
      if (!isObj(top)) return;
      const ctx = top['@context'];
      const ctxOk = list(ctx).some((c) => (typeof c === 'string' && /^https?:\/\/schema\.org\/?$/.test(c.trim())) || (isObj(c) && /^https?:\/\/schema\.org\/?$/.test(str(c['@vocab']))));
      const graph = Array.isArray(top['@graph']) ? top['@graph'] : null;
      if (!ctxOk) findings.push({ level: 'fix', id: 'context', path: `block ${bi + 1}`, text: `Block ${bi + 1} has no schema.org "@context" (found ${JSON.stringify(ctx === undefined ? null : ctx)}). Set "@context": "https://schema.org".`, source: SRC.policies });
      const members = graph ? graph : [top];
      members.forEach((n, ni) => {
        if (!isObj(n)) return;
        const path = graph ? `block ${bi + 1} @graph[${ni}]` : `block ${bi + 1}${Array.isArray(data) ? `[${ti}]` : ''}`;
        if (!typesOf(n).length) {
          findings.push({ level: 'fix', id: 'no-type', path, text: `${path} has no "@type", so nothing can tell what it describes.`, source: SRC.policies });
          return;
        }
        nodes.push({ node: n, path });
      });
    });
  });
  return nodes;
}

function checkRating(n, path, add, textNorm) {
  if (has(n.aggregateRating)) {
    const ar = isObj(n.aggregateRating) ? n.aggregateRating : {};
    if (!has(ar.ratingValue)) add('fix', 'rating-no-value', `${path}.aggregateRating`, 'aggregateRating has no ratingValue. Google\'s review snippet docs require it.', SRC.review);
    if (!has(ar.ratingCount) && !has(ar.reviewCount)) add('fix', 'rating-no-count', `${path}.aggregateRating`, 'aggregateRating needs ratingCount or reviewCount (Google: "At least one of ratingCount or reviewCount is required").', SRC.review);
    if (textNorm !== null && has(ar.ratingValue) && !visibleHas(textNorm, ar.ratingValue)) {
      add('fix', 'rating-not-visible', `${path}.aggregateRating`, `The rating ${str(ar.ratingValue)} does not appear in the page text. Google: "Don't mark up content that is not visible to readers of the page." Show the rating and its count on the page, or remove the markup.`, SRC.policies);
    }
  }
  list(n.review).forEach((rv, i) => {
    if (!isObj(rv)) return;
    if (!has(rv.author)) add('fix', 'review-no-author', `${path}.review[${i}]`, 'A review has no author. Google\'s review snippet docs require it.', SRC.review);
    if (!isObj(rv.reviewRating) || !has(rv.reviewRating.ratingValue)) add('fix', 'review-no-rating', `${path}.review[${i}]`, 'A review has no reviewRating.ratingValue. Google\'s review snippet docs require it.', SRC.review);
  });
}

function priceOf(offer) {
  if (!isObj(offer)) return null;
  if (has(offer.price)) return str(offer.price);
  if (isObj(offer.priceSpecification) && has(offer.priceSpecification.price)) return str(offer.priceSpecification.price);
  return null;
}

const CHECKS = {
  software(n, path, add, textNorm) {
    if (!has(n.name)) add('fix', 'no-name', path, 'No "name". Google lists name as required for software app markup.', SRC.software);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    const offers = list(n.offers);
    const prices = offers.map(priceOf).filter((p) => p !== null);
    if (!offers.length) add('eligibility', 'no-offers', path, 'No "offers". Google requires offers.price for software app rich results; set price to 0 for a free app.', SRC.software);
    else if (!prices.length) {
      const low = offers.some((o) => isObj(o) && has(o.lowPrice));
      add('eligibility', 'no-price', `${path}.offers`, low ? 'offers has lowPrice but no price. Google\'s software app docs ask for offers.price.' : 'offers has no price. Google requires offers.price (0 for a free app).', SRC.software);
    } else if (textNorm !== null) {
      prices.forEach((p) => { if (!priceVisible(textNorm, p)) add('fix', 'price-not-visible', `${path}.offers`, `The price ${p} does not appear in the page text. Mark up the price the page shows.`, SRC.policies); });
    }
    if (!has(n.aggregateRating) && !has(n.review)) {
      add('eligibility', 'no-rating', path, 'Neither aggregateRating nor review. Google requires one of them for software app rich results. Add one only if real ratings are shown on this page; otherwise accept no software rich result rather than invent one.', SRC.software);
    }
    checkRating(n, path, add, textNorm);
    if (!has(n.applicationCategory)) add('improve', 'no-category', path, 'No applicationCategory (Google recommends it, as a supported app type such as BusinessApplication).', SRC.software);
    if (!has(n.operatingSystem)) add('improve', 'no-os', path, 'No operatingSystem (Google recommends it: the operating system(s) required to use the app).', SRC.software);
  },

  product(n, path, add, textNorm) {
    if (!has(n.name)) add('fix', 'no-name', path, 'No "name". Google lists name as required for product snippets.', SRC.product);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    if (!has(n.review) && !has(n.aggregateRating) && !has(n.offers)) add('eligibility', 'no-review-rating-offer', path, 'Product snippets require one of review, aggregateRating or offers.', SRC.product);
    list(n.offers).forEach((o, i) => {
      if (!isObj(o)) return;
      const p = priceOf(o);
      if (p === null && !has(o.lowPrice)) add('eligibility', 'offer-no-price', `${path}.offers[${i}]`, 'An Offer has no price (or priceSpecification.price), which Google requires.', SRC.product);
      if (p !== null && !has(o.priceCurrency)) add('improve', 'offer-no-currency', `${path}.offers[${i}]`, 'An Offer has no priceCurrency, which Google recommends for product snippets.', SRC.product);
      if (p !== null && textNorm !== null && !priceVisible(textNorm, p)) add('fix', 'price-not-visible', `${path}.offers[${i}]`, `The price ${p} does not appear in the page text.`, SRC.policies);
    });
    checkRating(n, path, add, textNorm);
  },

  organization(n, path, add, textNorm) {
    // Google: "There are no required properties"; everything below is recommended.
    [['name', 'name'], ['url', 'url'], ['logo', 'logo'], ['sameAs', 'sameAs (your official profiles)'], ['description', 'description']].forEach(([k, label]) => {
      if (!has(n[k])) add('improve', 'org-no-' + k.toLowerCase(), path, `No ${label}. Google has no required Organization properties but recommends adding the relevant ones.`, SRC.organization);
    });
    if (has(n.url) && !/^https?:\/\//.test(str(n.url))) add('fix', 'org-url-relative', path, `url "${str(n.url)}" is not an absolute URL.`, SRC.sOrganization);
    const logo = isObj(n.logo) ? str(n.logo.url || n.logo.contentUrl) : str(n.logo);
    if (has(n.logo) && !/^https?:\/\//.test(logo)) add('fix', 'org-logo-url', path, 'logo is not an absolute image URL (or ImageObject with a url).', SRC.sOrganization);
    if (has(n.name) && textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    if (has(n.aggregateRating) || has(n.review)) {
      add('info', 'org-self-serving', path, 'Organization markup carries ratings or reviews. Google: if the entity controls the reviews about itself, pages using Organization markup are ineligible for the star review feature.', SRC.review);
      checkRating(n, path, add, textNorm);
    }
  },

  video(n, path, add, textNorm) {
    // Google's required VideoObject properties: name, thumbnailUrl, uploadDate.
    if (!has(n.name)) add('eligibility', 'video-no-name', path, 'No "name". Google requires the video\'s title for video results.', SRC.video);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('improve', 'video-name-not-visible', path, `The video title "${str(n.name).slice(0, 80)}" is not in the page text. Show the title next to the video.`, SRC.policies);
    if (!has(n.thumbnailUrl)) add('eligibility', 'video-no-thumbnail', path, 'No "thumbnailUrl". Google requires a URL of the video\'s own thumbnail image.', SRC.video);
    if (!has(n.uploadDate)) add('eligibility', 'video-no-upload-date', path, 'No "uploadDate". Google requires the date the video was first published, in ISO 8601.', SRC.video);
    else if (!parseIsoDate(n.uploadDate)) add('fix', 'video-bad-date', path, `uploadDate "${str(n.uploadDate)}" is not an ISO 8601 date.`, SRC.video);
    else if (/T/.test(str(n.uploadDate)) && !/(Z|[+-]\d{2}:?\d{2})$/.test(str(n.uploadDate))) add('improve', 'video-date-no-zone', path, 'uploadDate has a time but no time zone. Google recommends including time zone information.', SRC.video);
    const missing = ['description', 'duration'].filter((k) => !has(n[k]));
    if (!has(n.contentUrl) && !has(n.embedUrl)) missing.push('contentUrl or embedUrl');
    if (missing.length) add('improve', 'video-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.video);
  },

  event(n, path, add, textNorm, today) {
    // Google's required Event properties: name, startDate, location, location.address.
    if (!has(n.name)) add('eligibility', 'event-no-name', path, 'No "name". Google requires the event\'s full title.', SRC.event);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The event name "${str(n.name).slice(0, 80)}" does not appear in the page text.`, SRC.policies);
    const start = has(n.startDate) ? parseIsoDate(n.startDate) : null;
    if (!has(n.startDate)) add('eligibility', 'event-no-start', path, 'No "startDate". Google requires the start date and time, in ISO 8601.', SRC.event);
    else if (!start) add('fix', 'event-bad-date', path, `startDate "${str(n.startDate)}" is not an ISO 8601 date.`, SRC.event);
    const end = has(n.endDate) ? parseIsoDate(n.endDate) : null;
    if (has(n.endDate) && !end) add('fix', 'event-bad-end', path, `endDate "${str(n.endDate)}" is not an ISO 8601 date.`, SRC.event);
    if (start && end && end < start) add('fix', 'event-end-before-start', path, 'endDate is before startDate.', SRC.sEvent);
    if (today && (end || start) && (end || start) < today) add('info', 'event-past', path, 'The event has ended. Keep the markup if the page stays up, but expect no event result for it.', SRC.event);
    const locs = list(n.location);
    const places = locs.filter((l) => isObj(l) && !typesOf(l).includes('VirtualLocation'));
    const virtual = locs.some((l) => isObj(l) && typesOf(l).includes('VirtualLocation')) || /Online/.test(str(n.eventAttendanceMode));
    if (!places.length) {
      if (virtual) add('info', 'event-online', path, 'This is an online-only event. Google: "Virtual experiences that have no real-world component aren\'t supported. Events must take place in a physical location." The markup is valid schema.org, but expect no Google event result.', SRC.event);
      else add('eligibility', 'event-no-location', path, 'No "location" with a place. Google requires the venue, with its address.', SRC.event);
    } else if (!places.some((l) => has(l.address))) add('eligibility', 'event-no-address', `${path}.location`, 'The location has no "address". Google requires the venue\'s address.', SRC.event);
    const missing = ['description', 'endDate', 'eventStatus', 'image', 'organizer', 'offers'].filter((k) => !has(n[k]));
    if (missing.length) add('improve', 'event-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.event);
  },

  localbusiness(n, path, add, textNorm) {
    // Google's required LocalBusiness properties: name, address.
    if (!has(n.name)) add('eligibility', 'local-no-name', path, 'No "name". Google requires the business name.', SRC.localBusiness);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    if (!has(n.address)) add('eligibility', 'local-no-address', path, 'No "address". Google requires the business\'s physical location.', SRC.localBusiness);
    const missing = ['telephone', 'url', 'openingHoursSpecification', 'geo', 'priceRange'].filter((k) => !has(n[k]));
    if (missing.length) add('improve', 'local-recommended', path, `Google recommends ${missing.join(', ')}, where they apply.`, SRC.localBusiness);
    if (has(n.aggregateRating) || has(n.review)) {
      add('info', 'org-self-serving', path, 'LocalBusiness markup carries ratings or reviews. Google: if the entity controls the reviews about itself, its pages are ineligible for the star review feature.', SRC.review);
      checkRating(n, path, add, textNorm);
    }
  },

  profile(n, path, add, textNorm) {
    // Google's required ProfilePage properties: mainEntity (a Person or Organization) with a name or alternateName.
    const me = list(n.mainEntity)[0];
    if (!isObj(me)) { add('eligibility', 'profile-no-entity', path, 'No "mainEntity". Google requires the Person or Organization the profile is about.', SRC.profilePage); return; }
    const t = typesOf(me);
    if (!t.includes('Person') && !t.some((x) => /Organization$/.test(x))) add('eligibility', 'profile-entity-type', `${path}.mainEntity`, `mainEntity is typed ${t.join('/') || 'nothing'}. Google expects a Person or an Organization.`, SRC.profilePage);
    if (!has(me.name) && !has(me.alternateName)) add('eligibility', 'profile-no-name', `${path}.mainEntity`, 'mainEntity has no "name" (or alternateName), which Google requires.', SRC.profilePage);
    else if (has(me.name) && textNorm !== null && !visibleHas(textNorm, me.name)) add('fix', 'name-not-visible', `${path}.mainEntity`, `The name "${str(me.name)}" does not appear in the page text.`, SRC.policies);
    const missing = ['description', 'image', 'sameAs'].filter((k) => !has(me[k]));
    if (missing.length) add('improve', 'profile-recommended', `${path}.mainEntity`, `Google recommends ${missing.join(', ')} on the person or organization.`, SRC.profilePage);
  },

  jobposting(n, path, add, textNorm, today) {
    // Google's required JobPosting properties: datePosted, description, hiringOrganization, jobLocation (or, for a fully
    // remote job, applicantLocationRequirements with jobLocationType TELECOMMUTE), title.
    if (!has(n.title)) add('eligibility', 'job-no-title', path, 'No "title". Google requires the job title (the title only, with no codes, dates, salary or company name).', SRC.jobPosting);
    else if (textNorm !== null && !visibleHas(textNorm, n.title)) add('fix', 'name-not-visible', path, `The job title "${str(n.title)}" does not appear in the page text.`, SRC.policies);
    if (!has(n.description)) add('eligibility', 'job-no-description', path, 'No "description". Google requires the full job description, in HTML.', SRC.jobPosting);
    else if (has(n.title) && norm(n.description) === norm(n.title)) add('eligibility', 'job-description-is-title', path, 'The description is the same as the title. Google: the description can\'t be the same as the title.', SRC.jobPosting);
    const posted = has(n.datePosted) ? parseIsoDate(n.datePosted) : undefined;
    if (posted === undefined) add('eligibility', 'job-no-date', path, 'No "datePosted". Google requires the date the employer first posted the job, in ISO 8601.', SRC.jobPosting);
    else if (posted === null) add('fix', 'date-format', path, `datePosted "${str(n.datePosted)}" is not an ISO 8601 date.`, SRC.jobPosting);
    else if (posted > today) add('fix', 'date-future', path, `datePosted (${str(n.datePosted)}) is in the future.`, SRC.policies);
    const org = list(n.hiringOrganization)[0];
    if (!has(org)) add('eligibility', 'job-no-org', path, 'No "hiringOrganization". Google requires the company offering the job (use "confidential" as its name to hire anonymously).', SRC.jobPosting);
    else if (isObj(org) && !has(org.name)) add('eligibility', 'job-org-no-name', `${path}.hiringOrganization`, 'hiringOrganization has no name.', SRC.jobPosting);
    const remote = list(n.jobLocationType).some((t) => str(t) === 'TELECOMMUTE');
    const locs = list(n.jobLocation);
    if (!locs.length) {
      if (!remote) add('eligibility', 'job-no-location', path, 'No "jobLocation". Google requires the place the employee reports to, unless the job is fully remote (jobLocationType TELECOMMUTE).', SRC.jobPosting);
      else if (!has(n.applicantLocationRequirements)) add('eligibility', 'job-remote-no-applicant-location', path, 'A fully remote job with no jobLocation needs applicantLocationRequirements: Google waives jobLocation only for remote jobs that include it.', SRC.jobPosting);
    }
    locs.forEach((l, i) => {
      const a = isObj(l) && isObj(l.address) ? l.address : null;
      if (!a || !has(a.addressCountry)) add('eligibility', 'job-location-no-country', `${path}.jobLocation${locs.length > 1 ? `[${i}]` : ''}`, 'jobLocation has no address.addressCountry, which Google requires.', SRC.jobPosting);
    });
    list(n.employmentType).forEach((t) => { if (!EMPLOYMENT.includes(str(t))) add('fix', 'job-employment-type', path, `employmentType "${str(t)}" is not one of Google's values (${EMPLOYMENT.join(', ')}, case-sensitive).`, SRC.jobPosting); });
    if (has(n.baseSalary)) {
      const v = isObj(n.baseSalary) && isObj(n.baseSalary.value) ? n.baseSalary.value : null;
      if (!v) add('fix', 'job-salary-shape', `${path}.baseSalary`, 'baseSalary needs a value (a QuantitativeValue with value, or minValue and maxValue, and unitText).', SRC.jobPosting);
      else {
        if (!SALARY_UNITS.includes(str(v.unitText))) add('fix', 'job-salary-unit', `${path}.baseSalary`, `baseSalary unitText "${str(v.unitText)}" must be one of ${SALARY_UNITS.join(', ')} (case-sensitive).`, SRC.jobPosting);
        if (!has(v.value) && !(has(v.minValue) && has(v.maxValue))) add('fix', 'job-salary-amount', `${path}.baseSalary`, 'baseSalary has neither value nor both minValue and maxValue.', SRC.jobPosting);
        if (!has(n.baseSalary.currency)) add('fix', 'job-salary-currency', `${path}.baseSalary`, 'baseSalary has no currency.', SRC.jobPosting);
        if (textNorm !== null) [v.value, v.minValue, v.maxValue].filter(has).forEach((x) => { if (!priceVisible(textNorm, x)) add('fix', 'job-salary-not-visible', `${path}.baseSalary`, `The salary figure ${str(x)} does not appear in the page text. Google: if you add salary to the structured data, add it to the job posting too.`, SRC.policies); });
      }
    }
    if (has(n.validThrough)) {
      const vt = parseIsoDate(n.validThrough);
      if (vt === null) add('fix', 'date-format', path, `validThrough "${str(n.validThrough)}" is not an ISO 8601 date.`, SRC.jobPosting);
      else if (vt < today) add('fix', 'job-expired', path, `validThrough (${str(n.validThrough)}) has passed. Google asks you to take expired postings down or remove their JobPosting markup.`, SRC.jobPosting);
    }
    const missing = ['baseSalary', 'employmentType', 'identifier', 'directApply'].filter((k) => !has(n[k]));
    if (missing.length) add('improve', 'job-recommended', path, `Google recommends ${missing.join(', ')}${has(n.validThrough) ? '' : ', and validThrough if the posting expires'}.`, SRC.jobPosting);
  },

  dataset(n, path, add, textNorm) {
    // Google's required Dataset properties: name, description (50 to 5,000 characters).
    if (!has(n.name)) add('eligibility', 'dataset-no-name', path, 'No "name". Google requires a descriptive name for the dataset.', SRC.dataset);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    const d = str(n.description);
    if (!d) add('eligibility', 'dataset-no-description', path, 'No "description". Google requires a summary of 50 to 5,000 characters.', SRC.dataset);
    else if (d.length < 50 || d.length > 5000) add('eligibility', 'dataset-description-length', path, `The description is ${d.length} characters. Google requires 50 to 5,000.`, SRC.dataset);
    list(n.distribution).forEach((dd, i) => {
      if (!isObj(dd) || !has(dd.contentUrl)) add('eligibility', 'dataset-download-no-url', `${path}.distribution${list(n.distribution).length > 1 ? `[${i}]` : ''}`, 'A distribution (DataDownload) has no contentUrl, the link to the download.', SRC.dataset);
      else if (!has(dd.encodingFormat)) add('improve', 'dataset-download-format', `${path}.distribution`, 'A distribution has no encodingFormat (the file format, such as text/csv). Google recommends it.', SRC.dataset);
    });
    const missing = ['creator', 'license', 'distribution', 'url', 'keywords', 'isAccessibleForFree'].filter((k) => !has(n[k]));
    if (missing.length) add('improve', 'dataset-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.dataset);
  },

  course(n, path, add, textNorm) {
    // Google's course list: name and description required; its guidelines add "Each course must have valid name and provider properties."
    if (!has(n.name)) add('eligibility', 'course-no-name', path, 'No "name". Google requires the course title.', SRC.course);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The course "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    const d = str(n.description);
    if (!d) add('eligibility', 'course-no-description', path, 'No "description". Google requires a course description.', SRC.course);
    else if (d.length > 60) add('info', 'course-description-long', path, `The description is ${d.length} characters; Google displays up to 60.`, SRC.course);
    const pv = list(n.provider)[0];
    if (!has(pv) || (isObj(pv) && !has(pv.name))) add('eligibility', 'course-no-provider', path, 'No provider with a name. Google: "Each course must have valid name and provider properties."', SRC.course);
  },

  recipe(n, path, add, textNorm, today) {
    // Google's required Recipe properties: image, name.
    if (!has(n.name)) add('eligibility', 'recipe-no-name', path, 'No "name". Google requires the name of the dish.', SRC.recipe);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name "${str(n.name)}" does not appear in the page text.`, SRC.policies);
    if (!has(n.image)) add('eligibility', 'recipe-no-image', path, 'No "image". Google requires an image of the finished dish.', SRC.recipe);
    ['prepTime', 'cookTime', 'totalTime'].forEach((k) => { if (has(n[k]) && !isIsoDuration(n[k])) add('fix', 'recipe-duration', path, `${k} "${str(n[k])}" is not an ISO 8601 duration such as PT20M.`, SRC.recipe); });
    if (has(n.datePublished)) {
      const d = parseIsoDate(n.datePublished);
      if (d === null) add('fix', 'date-format', path, `datePublished "${str(n.datePublished)}" is not an ISO 8601 date.`, SRC.recipe);
      else if (d > today) add('fix', 'date-future', path, `datePublished (${str(n.datePublished)}) is in the future.`, SRC.policies);
    }
    checkRating(n, path, add, textNorm);
    const missing = ['author', 'datePublished', 'description', 'recipeIngredient', 'recipeInstructions', 'prepTime', 'cookTime', 'recipeYield', 'recipeCategory', 'recipeCuisine', 'keywords'].filter((k) => !has(n[k]));
    if (!(isObj(n.nutrition) && has(n.nutrition.calories))) missing.push('nutrition.calories');
    if (missing.length) add('improve', 'recipe-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.recipe);
  },

  faq(n, path, add, textNorm) {
    add('info', 'faq-retired', path, 'Google stopped showing FAQ rich results on 7 May 2026 and removed the FAQ documentation on 15 June 2026. The markup is still valid schema.org; keep it only where it mirrors a visible FAQ, and expect no Google appearance from it.', SRC.changelog);
    const qs = list(n.mainEntity);
    if (!qs.length) { add('fix', 'faq-empty', path, 'FAQPage has no mainEntity, so it lists no questions.', SRC.sWebPage); return; }
    qs.forEach((q, i) => {
      const qp = `${path}.mainEntity[${i}]`;
      if (!isObj(q) || !typesOf(q).includes('Question')) { add('fix', 'faq-not-question', qp, 'An entry in mainEntity is not a Question.', SRC.sAccepted); return; }
      if (!has(q.name)) add('fix', 'faq-no-question-text', qp, 'A Question has no name (the question text).', SRC.sAccepted);
      const a = list(q.acceptedAnswer)[0];
      const aText = isObj(a) ? str(a.text) : '';
      if (!aText) add('fix', 'faq-no-answer', qp, 'A Question has no acceptedAnswer with text.', SRC.sAccepted);
      if (textNorm !== null) {
        if (has(q.name) && !visibleHas(textNorm, q.name)) add('fix', 'faq-q-not-visible', qp, `The question "${str(q.name).slice(0, 80)}" is not in the page text. Mark up only the FAQ readers can see.`, SRC.policies);
        if (aText && !visibleHas(textNorm, aText, 120)) add('fix', 'faq-a-not-visible', qp, 'An answer does not match the page text. The marked-up answer must be the one readers see.', SRC.policies);
      }
    });
  },

  howto(n, path, add, textNorm) {
    add('info', 'howto-retired', path, 'Google removed its How-to documentation on 14 September 2023, as the rich result "is no longer shown in search results, on both desktop and mobile devices". The markup is still valid schema.org.', SRC.changelog);
    if (!has(n.name)) add('improve', 'howto-no-name', path, 'No name: say what the instructions achieve.', SRC.sHowTo);
    const steps = list(n.step);
    if (!steps.length) { add('fix', 'howto-no-steps', path, 'HowTo has no step, so it describes no instructions.', SRC.sHowTo); return; }
    steps.forEach((s, i) => {
      const sp = `${path}.step[${i}]`;
      if (typeof s === 'string') { if (textNorm !== null && !visibleHas(textNorm, s, 120)) add('fix', 'howto-step-not-visible', sp, 'A step is not in the page text.', SRC.policies); return; }
      if (!isObj(s)) return;
      const t = typesOf(s);
      if (!t.some((x) => ['HowToStep', 'HowToSection', 'CreativeWork'].includes(x))) add('fix', 'howto-step-type', sp, `A step is typed ${t.join('/') || 'nothing'}; schema.org expects HowToStep, HowToSection, CreativeWork or Text.`, SRC.sHowTo);
      const words = str(s.text) || str(s.name);
      if (!words && !has(s.itemListElement)) add('improve', 'howto-step-empty', sp, 'A step has no text, name or itemListElement, so it says nothing.', SRC.sHowToStep);
      if (words && textNorm !== null && !visibleHas(textNorm, words, 120)) add('fix', 'howto-step-not-visible', sp, `The step "${words.slice(0, 60)}" is not in the page text.`, SRC.policies);
    });
  },

  article(n, path, add, textNorm, today) {
    // Google: "There are no required properties"; recommended: author, dateModified, datePublished, headline, image.
    if (!has(n.headline)) add('improve', 'article-no-headline', path, 'No headline (Google recommends it; keep it concise).', SRC.article);
    else if (textNorm !== null && !visibleHas(textNorm, n.headline)) add('fix', 'headline-not-visible', path, `The headline "${str(n.headline).slice(0, 80)}" is not in the page text.`, SRC.policies);
    if (!has(n.image)) add('improve', 'article-no-image', path, 'No image (Google recommends it).', SRC.article);
    const authors = list(n.author);
    if (!authors.length) add('improve', 'article-no-author', path, 'No author (Google recommends author, author.name and author.url).', SRC.article);
    authors.forEach((a, i) => {
      const ap = `${path}.author${authors.length > 1 ? `[${i}]` : ''}`;
      if (!isObj(a)) { add('improve', 'author-not-typed', ap, 'author is plain text. Google: use the Person type for people and Organization for organizations.', SRC.article); return; }
      const t = typesOf(a);
      if (!t.includes('Person') && !t.includes('Organization')) add('improve', 'author-type', ap, `author is typed ${t.join('/') || 'nothing'}. Google: use Person for people, Organization for organizations (not Thing).`, SRC.article);
      if (!has(a.name)) add('improve', 'author-no-name', ap, 'author has no name.', SRC.article);
      if (!has(a.url)) add('improve', 'author-no-url', ap, 'author has no url (a page about the author; Google recommends it).', SRC.article);
    });
    const pub = has(n.datePublished) ? parseIsoDate(n.datePublished) : undefined;
    const mod = has(n.dateModified) ? parseIsoDate(n.dateModified) : undefined;
    if (pub === undefined) add('improve', 'article-no-published', path, 'No datePublished (Google recommends it).', SRC.article);
    if (mod === undefined) add('improve', 'article-no-modified', path, 'No dateModified (Google recommends it).', SRC.article);
    if (pub === null) add('fix', 'date-format', path, `datePublished "${str(n.datePublished)}" is not an ISO 8601 date.`, SRC.sArticle);
    if (mod === null) add('fix', 'date-format', path, `dateModified "${str(n.dateModified)}" is not an ISO 8601 date.`, SRC.sArticle);
    if (pub && mod && mod < pub) add('fix', 'modified-before-published', path, 'dateModified is earlier than datePublished.', SRC.sArticle);
    [['datePublished', pub], ['dateModified', mod]].forEach(([k, d]) => { if (d && d > today) add('fix', 'date-future', path, `${k} (${str(n[k])}) is in the future.`, SRC.policies); });
  },

  breadcrumb(n, path, add, textNorm) {
    const items = list(n.itemListElement);
    if (items.length < 2) add('eligibility', 'crumb-too-short', path, `BreadcrumbList has ${items.length} ListItem${items.length === 1 ? '' : 's'}; Google asks for at least two.`, SRC.breadcrumb);
    const positions = [];
    items.forEach((it, i) => {
      const ip = `${path}.itemListElement[${i}]`;
      if (!isObj(it)) { add('fix', 'crumb-not-item', ip, 'An entry is not a ListItem.', SRC.breadcrumb); return; }
      const nameV = has(it.name) ? it.name : isObj(it.item) ? it.item.name : undefined;
      if (!has(nameV)) add('fix', 'crumb-no-name', ip, 'A ListItem has no name (Google requires it).', SRC.breadcrumb);
      else if (textNorm !== null && !visibleHas(textNorm, nameV)) add('fix', 'crumb-not-visible', ip, `The breadcrumb "${str(nameV)}" is not in the page text.`, SRC.policies);
      const pos = Number(it.position);
      if (!has(it.position) || !Number.isInteger(pos)) add('fix', 'crumb-no-position', ip, 'A ListItem has no whole-number position (Google requires it; position 1 is the start of the trail).', SRC.breadcrumb);
      else positions.push(pos);
      const last = i === items.length - 1;
      const url = isObj(it.item) ? str(it.item['@id'] || it.item.url) : str(it.item);
      if (!last && !url) add('fix', 'crumb-no-item', ip, 'A ListItem other than the last has no item URL (Google requires it except for the last crumb).', SRC.breadcrumb);
      if (url && !/^https?:\/\//.test(url)) add('improve', 'crumb-relative', ip, `item "${url}" is not an absolute URL.`, SRC.breadcrumb);
    });
    if (positions.length) {
      const sorted = [...positions].sort((a, b) => a - b);
      const seq = sorted.every((p, i) => p === i + 1);
      if (!seq) add('improve', 'crumb-sequence', path, `Positions are ${positions.join(', ')}; number them 1, 2, 3 ... from the start of the trail.`, SRC.breadcrumb);
    }
  },
};

function check(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) die('Config must be a JSON object.');
  if (cfg.generate !== undefined) return generate(cfg);
  const unknownKeys = Object.keys(cfg).filter((k) => !['pageType', 'jsonld', 'html', 'visibleText', 'today'].includes(k));
  if (unknownKeys.length) die(`Unrecognised field${unknownKeys.length > 1 ? 's' : ''}: ${unknownKeys.map((k) => '"' + k + '"').join(', ')}.`, 'Expected: pageType, jsonld, html, visibleText, today.');
  let kind = null;
  if (cfg.pageType !== undefined && cfg.pageType !== null && cfg.pageType !== '') {
    kind = ALIASES[String(cfg.pageType).toLowerCase().replace(/\s+/g, '')];
    if (!kind) die(`Unknown pageType "${cfg.pageType}".`, 'Use one of: software, product, organization, faq, howto, article, breadcrumb, video, event, localbusiness, profile, jobposting, dataset, course, recipe.');
  }
  let today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  if (cfg.today !== undefined) {
    today = parseIsoDate(cfg.today);
    if (!today) die('"today" must be a date as YYYY-MM-DD.');
  }

  // ---- gather JSON-LD blocks and visible text
  const blocks = [];
  let text = null;
  if (typeof cfg.html === 'string' && cfg.html.trim()) {
    blocks.push(...extractLd(cfg.html));
    text = htmlToText(cfg.html);
  }
  const j = cfg.jsonld;
  if (typeof j === 'string' && j.trim()) {
    if (/<script\b/i.test(j)) {
      blocks.push(...extractLd(j));
      if (text === null && /<(body|p|h1|h2|div|main)\b/i.test(j)) text = htmlToText(j);
    } else blocks.push(j);
  } else if (j && typeof j === 'object') blocks.push(j);
  if (typeof cfg.visibleText === 'string' && cfg.visibleText.trim()) text = (text ? text + ' ' : '') + cfg.visibleText;
  if (!blocks.length) die('No JSON-LD found.', 'Set "jsonld" (an object, a JSON string, or HTML with <script type="application/ld+json">), or "html".');

  const findings = [];
  const add = (level, id, path, textMsg, source) => findings.push({ level, id, path, text: textMsg, source });
  const nodes = collectNodes(blocks, findings);
  // A carousel (ItemList) holds its entities inside ListItems; check those entities too.
  const lists = nodes.filter((x) => typesOf(x.node).includes('ItemList'));
  lists.forEach((x) => list(x.node.itemListElement).forEach((it, i) => {
    if (isObj(it) && isObj(it.item) && typesOf(it.item).length) nodes.push({ node: it.item, path: `${x.path}.itemListElement[${i}].item` });
  }));
  const textNorm = text === null ? null : norm(text);

  // ---- which nodes to check
  const found = nodes.map((x) => ({ path: x.path, types: typesOf(x.node) }));
  // Every node of a known type is checked; the page type decides which one must exist.
  const targets = [];
  nodes.forEach((x) => {
    const k = kind && isType(x.node, kind) ? kind : Object.keys(KINDS).find((kk) => isType(x.node, kk));
    if (k) targets.push({ ...x, kind: k });
  });
  if (kind && nodes.length && !targets.some((t) => t.kind === kind)) {
    add('fix', 'type-missing', '-', `The page is a ${kind} page but no ${KINDS[kind].label} node was found (found: ${[...new Set(found.flatMap((f) => f.types))].join(', ') || 'none'}).`, SRC.policies);
  }
  targets.forEach((t) => CHECKS[t.kind](t.node, t.path, add, textNorm, today));

  // Course list: Google needs at least three courses, with Carousel (ItemList) markup on a summary or all-in-one page.
  const courses = targets.filter((t) => t.kind === 'course');
  if (kind === 'course' || courses.length) {
    const courseLists = lists.filter((x) => list(x.node.itemListElement).length);
    if (!courseLists.length) {
      if (courses.length) add('info', 'course-needs-summary', '-', 'No ItemList on this page. Google: a course details page "must be paired with a summary page that contains the ItemList markup", which lists at least three courses.', SRC.course);
    } else courseLists.forEach((x) => {
      const items = list(x.node.itemListElement);
      if (items.length < 3) add('eligibility', 'course-too-few', x.path, `The ItemList has ${items.length} item${items.length === 1 ? '' : 's'}. Google: "You must mark up at least three courses."`, SRC.course);
      const urls = [];
      items.forEach((it, i) => {
        const ip = `${x.path}.itemListElement[${i}]`;
        if (!isObj(it) || !Number.isInteger(Number(it.position)) || !has(it.position)) add('eligibility', 'list-no-position', ip, 'A ListItem has no whole-number position, which Google requires.', SRC.carousel);
        const u = isObj(it) ? str(it.url) || (isObj(it.item) ? str(it.item.url) : '') : '';
        if (!u) add('eligibility', 'list-no-url', ip, 'A ListItem has no url. Google requires a unique URL for each item.', SRC.carousel);
        else if (urls.includes(u)) add('eligibility', 'list-duplicate-url', ip, `The URL ${u} is used twice. Google: each item must have a unique URL.`, SRC.carousel);
        else urls.push(u);
      });
    });
  }

  if (textNorm === null) add('info', 'no-visible-text', '-', 'No page text supplied, so nothing was checked against what readers see. Set "html" or "visibleText" to run those checks.', SRC.policies);
  add('info', 'ai-features', '-', 'Google says there is "no special schema.org structured data" needed for AI Overviews or AI Mode, and lists "making sure your structured data matches the visible text on the page" among the fundamentals.', SRC.aiFeatures);

  const count = (lvl) => findings.filter((f) => f.level === lvl).length;
  const fixes = count('fix');
  const elig = count('eligibility');
  const label = kind ? KINDS[kind].label : 'the page';
  let verdict;
  if (fixes) verdict = { level: 'fix', headline: 'Fix before publishing', body: `${fixes} issue${fixes > 1 ? 's' : ''} break the markup or describe something the page does not show.` };
  else if (elig) verdict = { level: 'valid', headline: 'Valid, not rich-result eligible', body: `The markup is sound, but ${elig} Google requirement${elig > 1 ? 's are' : ' is'} missing for ${label} rich results.` };
  else if (textNorm === null) verdict = { level: 'valid-unchecked', headline: 'Valid markup, not checked against the page', body: `No broken or unsupported markup found for ${label}, but no page text was supplied, so ratings, prices and names were not compared with what readers see. Set "html" or "visibleText" for a publish verdict.` };
  else verdict = { level: 'ready', headline: 'Ready to publish', body: `No broken or unsupported markup found for ${label}, and what it marks up appears in the page text.` };

  const fixList = findings.filter((f) => f.level === 'fix' || f.level === 'eligibility' || f.level === 'improve')
    .map((f) => ({ level: f.level, path: f.path, do: f.text, source: f.source }));

  return { pageType: kind, checked: targets.map((t) => ({ path: t.path, type: typesOf(t.node).join('/') })), found, visibleTextChecked: textNorm !== null, findings, fixes: fixList, verdict };
}
// ===================== GENERATE: JSON-LD, meta tags and llms.txt from a form =====================
// The fix step after the checker: builds markup only from what the user enters (no invented ratings,
// prices or dates), then runs the result through check() above. Every rule names its source.
const GSRC = {
  siteNames: G + 'site-names',
  titleLinks: G + 'title-link',
  snippet: G + 'snippet',
  canonical: 'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
  ogp: 'https://ogp.me/',
  llms: 'https://llmstxt.org/',
};
const GEN_TYPES = ['home', 'software', 'product', 'article', 'video', 'event', 'localbusiness', 'profile', 'jobposting', 'dataset', 'courselist', 'recipe', 'other'];
const GEN_FIELDS = ['pageType', 'url', 'title', 'description', 'image', 'siteName', 'organization', 'software', 'product', 'article', 'video', 'event', 'localBusiness', 'profile', 'jobPosting', 'dataset', 'courseList', 'recipe', 'breadcrumbs', 'llms', 'html', 'visibleText'];
const ADDRESS = ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry'];
const GEN_SUB = {
  organization: ['name', 'url', 'logo', 'description', 'sameAs'],
  software: ['name', 'description', 'applicationCategory', 'operatingSystem', 'price', 'priceCurrency', 'ratingValue', 'ratingCount', 'reviewAuthor', 'reviewRating', 'reviewBody'],
  product: ['name', 'description', 'image', 'brand', 'sku', 'price', 'priceCurrency', 'availability', 'ratingValue', 'ratingCount', 'reviewAuthor', 'reviewRating', 'reviewBody'],
  article: ['headline', 'authorName', 'authorUrl', 'authorType', 'datePublished', 'dateModified', 'image', 'publisherName'],
  video: ['name', 'description', 'thumbnailUrl', 'uploadDate', 'duration', 'contentUrl', 'embedUrl'],
  event: ['name', 'description', 'startDate', 'endDate', 'venueName'].concat(ADDRESS, ['onlineUrl', 'organizerName', 'organizerUrl', 'image', 'price', 'priceCurrency', 'offerUrl']),
  localBusiness: ['name', 'businessType', 'description', 'telephone', 'url', 'image', 'priceRange'].concat(ADDRESS),
  profile: ['name', 'entityType', 'jobTitle', 'description', 'image', 'url', 'sameAs', 'worksFor', 'dateCreated', 'dateModified'],
  jobPosting: ['title', 'description', 'datePosted', 'validThrough', 'employmentType', 'organizationName', 'organizationUrl', 'organizationLogo',
    'remote', 'applicantCountry'].concat(ADDRESS, ['salaryMin', 'salaryMax', 'salaryCurrency', 'salaryUnit', 'identifier', 'directApply']),
  dataset: ['name', 'description', 'url', 'license', 'creatorName', 'creatorType', 'creatorUrl', 'keywords', 'isAccessibleForFree', 'temporalCoverage', 'version', 'identifier', 'downloads'],
  courseList: ['providerName', 'providerUrl', 'courses'],
  recipe: ['name', 'image', 'description', 'authorName', 'datePublished', 'prepTime', 'cookTime', 'totalTime', 'recipeYield', 'recipeCategory', 'recipeCuisine', 'keywords', 'calories', 'ingredients', 'instructions', 'ratingValue', 'ratingCount'],
  llms: ['name', 'summary', 'details', 'sections'],
};
// Google's product snippet docs list these availability values.
const AVAILABILITY = ['InStock', 'OutOfStock', 'PreOrder', 'PreSale', 'BackOrder', 'Discontinued', 'LimitedAvailability', 'OnlineOnly', 'InStoreOnly', 'SoldOut'];
const MAX_TEXT = 5000;
const LD_RE = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>[\s\S]*?<\/script>/gi;
const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const oneLine = (v) => String(v).replace(/\s+/g, ' ').trim();
const mdText = oneLine;

function genText(v, label) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') die(`"${label}" must be text.`);
  const s = String(v).trim();
  if (s.length > MAX_TEXT) die(`"${label}" is over ${MAX_TEXT} characters.`);
  return s;
}
function genObj(v, label) {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) die(`"generate.${label}" must be an object.`);
  Object.keys(v).forEach((k) => { if (!GEN_SUB[label].includes(k)) die(`Unknown field "generate.${label}.${k}".`, 'Allowed: ' + GEN_SUB[label].join(', ') + '.'); });
  // Lists and true/false fields are checked where they are used; every other field is text.
  const NOT_TEXT = ['sameAs', 'sections', 'remote', 'directApply', 'isAccessibleForFree', 'employmentType', 'keywords', 'downloads', 'courses', 'ingredients', 'instructions'];
  Object.keys(v).forEach((k) => { if (!NOT_TEXT.includes(k)) genText(v[k], `generate.${label}.${k}`); });
  return v;
}
// A full http(s) address: parsed, no spaces or quotes, no user name or password, a dotted host.
// Returns the normalised address (fragment kept; the page URL drops it separately).
function genUrl(v, label, required, hint) {
  if (v !== undefined && v !== null && typeof v !== 'string') die(`${label} must be text.`);
  const raw = str(v);
  if (!raw) { if (required) die(`Give ${label}.`, hint || 'A full address such as https://example.com/pricing.'); return ''; }
  const bad = () => die(`${label} must be a full address starting with http:// or https:// (got "${raw}").`, hint || 'A full address such as https://example.com/page.');
  if (/[\s"'<>\\`{}|^]/.test(raw)) bad();
  let u;
  try { u = new URL(raw); } catch (e) { bad(); }
  if (!/^https?:$/.test(u.protocol) || !/^https?:\/\//i.test(raw) || !/\./.test(u.hostname) || /\.$/.test(u.hostname)) bad();
  if (u.username || u.password) die(`${label} contains a user name or password; remove it before publishing.`);
  return u.href;
}
function genPrice(v, label) {
  if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') die(`"${label}" must be a number.`);
  const raw = str(v).replace(/^\$/, '').replace(/\s/g, '');
  if (!raw) return null;
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(raw)) die(`${label} must be a number such as 49, 1,299 or 49.00 (got "${str(v)}").`);
  return raw.replace(/,/g, '');
}
function genCurrency(v, label) {
  const c = str(v).toUpperCase();
  if (c && !/^[A-Z]{3}$/.test(c)) die(`${label} must be a three-letter currency code such as USD or EUR (got "${str(v)}").`, 'Google asks for the ISO 4217 currency code.');
  return c;
}
function genRating(o, path, add, label) {
  const v = str(o.ratingValue), c = str(o.ratingCount);
  if (!v && !c) return null;
  if (!v || !c) { add('improve', 'rating-incomplete', path, `Only half a rating was entered, so it was left out. Google's review snippet docs ask for a value and a count; give both, or neither.`, SRC.review); return null; }
  if (!/^\d+(\.\d+)?$/.test(v) || +v < 1 || +v > 5) die(`${label}.ratingValue must be a number from 1 to 5 (got "${v}").`, 'Google assumes a 1 to 5 scale when no bestRating is given; this generator uses that scale.');
  if (!/^\d+$/.test(c) || +c < 1) die(`${label}.ratingCount must be a whole number of 1 or more (got "${c}").`);
  add('info', 'rating-visible', path, `A rating of ${v} from ${c} ratings was included because you entered it. Google: "Don't mark up content that is not visible to readers of the page." Show the same rating and count on the page.`, SRC.policies);
  return { '@type': 'AggregateRating', ratingValue: v, ratingCount: c };
}
// One review of the thing on the page, only with both an author and a rating (Google's review snippet requires both).
function genReview(o, path, add, label) {
  const a = oneLine(str(o.reviewAuthor)), v = str(o.reviewRating), b = oneLine(str(o.reviewBody));
  if (!a && !v && !b) return null;
  if (!a || !v) { add('improve', 'review-incomplete', path, 'A review needs both an author and a rating, so it was left out. Google\'s review snippet docs require author and reviewRating.ratingValue.', SRC.review); return null; }
  if (!/^\d+(\.\d+)?$/.test(v) || +v < 1 || +v > 5) die(`${label}.reviewRating must be a number from 1 to 5 (got "${v}").`);
  const r = { '@type': 'Review', author: { '@type': 'Person', name: a }, reviewRating: { '@type': 'Rating', ratingValue: v, bestRating: '5' } };
  if (b) r.reviewBody = b;
  add('info', 'review-visible', path, `A review by ${a} was included because you entered it. Show the same review on the page; Google's review snippet guidelines ask for reviews readers can see.`, SRC.review);
  return r;
}
// Comma-separated text or a list, as a list of trimmed values.
function genList(v, label, max) {
  if (v === undefined || v === null || v === '') return [];
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!arr) die(`"${label}" must be a list or comma-separated text.`);
  const out = arr.map((x) => { if (typeof x !== 'string') die(`Each "${label}" entry must be text.`); return oneLine(x); }).filter(Boolean);
  if (out.length > max) die(`"${label}" has more than ${max} entries.`);
  return out;
}
function genBool(v, label) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'boolean') die(`"${label}" must be true or false.`);
  return v;
}

// YYYY-MM-DD, or a date and time in ISO 8601 (T separator, valid hours and minutes, optional zone).
function genDate(v, label, path, add, src) {
  const s = str(v);
  const m = /^(\d{4}-\d{2}-\d{2})(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(s);
  if (!m || !parseIsoDate(m[1])) die(`"${label}" must be an ISO 8601 date such as 2026-10-29 or 2026-10-29T09:00:00+01:00 (got "${s}").`);
  if (m[2] !== undefined && !m[5]) add('improve', 'date-no-zone', path, `${label.replace(/^.*\./, '')} has a time but no time zone. Google: "We recommend that you provide timezone information".`, src || SRC.article);
  return s;
}
function setIf(o, k, v) { if (has(v)) o[k] = typeof v === 'string' ? v.trim() : v; }
// A PostalAddress from whichever address fields were given; null when none were.
function genAddress(o) {
  const a = { '@type': 'PostalAddress' };
  ADDRESS.forEach((k) => setIf(a, k, oneLine(str(o[k]))));
  return Object.keys(a).length > 1 ? a : null;
}
// ISO 8601 duration such as PT1M54S or PT2H.
function genDuration(v, label) {
  const s = str(v).toUpperCase();
  if (!s) return '';
  if (!/^P(?=\d|T\d)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/.test(s)) die(`"${label}" must be an ISO 8601 duration such as PT1M54S (1 minute 54 seconds) or PT1H (got "${str(v)}").`);
  return s;
}
function genSameAs(v, label) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 20) die(`"${label}" must be a list of up to 20 profile URLs.`);
  return v.map((u, i) => { if (typeof u !== 'string') die(`${label}[${i}] must be a profile URL.`); return genUrl(u, `${label}[${i}]`, false); }).filter(Boolean);
}

function generate(cfg) {
  const extra = Object.keys(cfg).filter((k) => !['generate', 'today'].includes(k));
  if (extra.length) die(`With "generate", the only other field is "today" (got ${extra.map((k) => '"' + k + '"').join(', ')}).`);
  if (cfg.today !== undefined && !parseIsoDate(cfg.today)) die('"today" must be a date as YYYY-MM-DD.');
  const g = cfg.generate;
  if (!isObj(g)) die('"generate" must be an object.');
  Object.keys(g).forEach((k) => { if (!GEN_FIELDS.includes(k)) die(`Unknown field "generate.${k}".`, 'Allowed: ' + GEN_FIELDS.join(', ') + '.'); });
  if (g.pageType !== undefined && g.pageType !== null && typeof g.pageType !== 'string') die('"generate.pageType" must be text.');
  const type = str(g.pageType).toLowerCase() || 'other';
  if (!GEN_TYPES.includes(type)) die(`"generate.pageType" must be one of ${GEN_TYPES.join(', ')}.`, 'FAQ and HowTo are left out: Google no longer shows those rich results.');
  ['title', 'description', 'siteName'].forEach((k) => { if (g[k] !== undefined && g[k] !== null && typeof g[k] !== 'string') die(`"generate.${k}" must be text.`); genText(g[k], 'generate.' + k); });
  ['html', 'visibleText'].forEach((k) => { if (g[k] !== undefined && g[k] !== null && typeof g[k] !== 'string') die(`"generate.${k}" must be text.`); });
  const findings = [];
  const add = (level, id, path, text, source) => findings.push({ level, id, path, text, source });
  const canonicalHint = 'Google: "Use absolute paths rather than relative paths" for canonical URLs.';
  let url = genUrl(g.url, 'the page URL ("generate.url")', true, canonicalHint);
  if (url.includes('#')) {
    url = url.replace(/#.*$/, '');
    add('info', 'fragment-removed', 'meta', `The #fragment was removed from the canonical and og:url. Google: "Don't specify a URL fragment as canonical."`, GSRC.canonical);
  }
  if (/[?&](utm_[a-z]+|gclid|fbclid|msclkid)=/i.test(url)) add('improve', 'tracking-in-canonical', 'meta', `The page URL carries tracking parameters (${url.replace(/^[^?]*/, '')}). Use the clean address as the canonical, so every tagged link points to one page.`, GSRC.canonical);
  const image = genUrl(g.image, 'the image URL ("generate.image")', false);
  const origin = new URL(url).origin;
  const nodes = [];

  // ---- the page's main entity
  if (type === 'home') {
    const o = genObj(g.organization, 'organization') || {};
    if (!str(o.name)) die('Give the organization\'s name ("generate.organization.name").', 'For the home page, the tool marks up your Organization and your WebSite.');
    const org = { '@context': 'https://schema.org', '@type': 'Organization', name: oneLine(o.name) };
    const orgUrl = genUrl(o.url, 'the organization URL', false);
    org.url = orgUrl || origin + '/';
    if (!orgUrl) add('info', 'default-org-url', 'Organization', `Organization url was set to ${origin}/, this page's home page. Enter the organization URL if your main site is elsewhere.`, SRC.organization);
    setIf(org, 'logo', genUrl(o.logo, 'the logo URL', false));
    setIf(org, 'description', oneLine(str(o.description)));
    if (o.sameAs !== undefined && o.sameAs !== null) {
      if (!Array.isArray(o.sameAs) || o.sameAs.length > 20) die('"generate.organization.sameAs" must be a list of up to 20 profile URLs.');
      const same = o.sameAs.map((u, i) => { if (typeof u !== 'string') die(`sameAs[${i}] must be a profile URL.`); return genUrl(u, `sameAs[${i}]`, false); }).filter(Boolean);
      if (same.length) org.sameAs = same;
    }
    nodes.push(org);
    const site = { '@context': 'https://schema.org', '@type': 'WebSite', name: oneLine(str(g.siteName)) || org.name, url: origin + '/' };
    if (!str(g.siteName)) add('info', 'default-site-name', 'WebSite', `WebSite name was set to the organization name, "${org.name}". Enter a site name if your site goes by another one.`, GSRC.siteNames);
    nodes.push(site);
    if (url.replace(/[?#].*$/, '').replace(/\/$/, '') !== origin) add('fix', 'website-not-home', 'WebSite', `WebSite markup belongs on the home page. Google: "The WebSite structured data must be on the home page of the site." Your URL is ${url}; use it on ${origin}/.`, GSRC.siteNames);
  } else if (type === 'software') {
    const s = genObj(g.software, 'software') || {};
    if (!str(s.name)) die('Give the software\'s name ("generate.software.name").');
    const n = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: oneLine(s.name) };
    setIf(n, 'description', oneLine(str(s.description)));
    setIf(n, 'applicationCategory', oneLine(str(s.applicationCategory)));
    setIf(n, 'operatingSystem', oneLine(str(s.operatingSystem)));
    const price = genPrice(s.price, 'software.price');
    const cur = genCurrency(s.priceCurrency, 'software.priceCurrency');
    if (price === null && cur) die('software.priceCurrency was given without software.price.');
    if (price !== null) {
      n.offers = { '@type': 'Offer', price };
      if (cur) n.offers.priceCurrency = cur;
      else if (+price > 0) add('improve', 'no-currency', 'SoftwareApplication', 'A price was given without a currency. Add priceCurrency, such as USD.', SRC.software);
    }
    const r = genRating(s, 'SoftwareApplication', add, 'software');
    if (r) n.aggregateRating = r;
    const rv = genReview(s, 'SoftwareApplication', add, 'software');
    if (rv) n.review = rv;
    nodes.push(n);
  } else if (type === 'product') {
    const s = genObj(g.product, 'product') || {};
    if (!str(s.name)) die('Give the product\'s name ("generate.product.name").');
    const n = { '@context': 'https://schema.org', '@type': 'Product', name: oneLine(s.name) };
    setIf(n, 'description', oneLine(str(s.description)));
    setIf(n, 'image', genUrl(s.image, 'the product image URL', false));
    if (has(s.brand)) n.brand = { '@type': 'Brand', name: oneLine(s.brand) };
    setIf(n, 'sku', oneLine(str(s.sku)));
    const price = genPrice(s.price, 'product.price');
    const cur = genCurrency(s.priceCurrency, 'product.priceCurrency');
    let av = '';
    if (has(s.availability)) {
      av = str(s.availability).replace(/^https?:\/\/schema\.org\//, '');
      if (!AVAILABILITY.includes(av)) die(`"product.availability" must be one of ${AVAILABILITY.join(', ')}.`);
    }
    if (price === null && (cur || av)) die('product.priceCurrency and product.availability go in the offer, so they need product.price.');
    if (price !== null) {
      n.offers = { '@type': 'Offer', price, url };
      if (cur) n.offers.priceCurrency = cur;
      if (av) n.offers.availability = 'https://schema.org/' + av;
    }
    const r = genRating(s, 'Product', add, 'product');
    if (r) n.aggregateRating = r;
    const rv = genReview(s, 'Product', add, 'product');
    if (rv) n.review = rv;
    nodes.push(n);
  } else if (type === 'article') {
    const a = genObj(g.article, 'article') || {};
    if (!str(a.headline)) die('Give the article\'s headline ("generate.article.headline").');
    const n = { '@context': 'https://schema.org', '@type': 'Article', headline: oneLine(a.headline) };
    setIf(n, 'image', genUrl(a.image, 'the article image URL', false));
    ['datePublished', 'dateModified'].forEach((k) => { if (has(a[k])) n[k] = genDate(a[k], 'article.' + k, 'Article', add); });
    if (!has(a.authorName) && (has(a.authorType) || has(a.authorUrl))) die('article.authorType and article.authorUrl need article.authorName.');
    if (has(a.authorName)) {
      const tRaw = str(a.authorType).toLowerCase() || 'person';
      const t = { person: 'Person', organization: 'Organization' }[tRaw];
      if (!t) die('"article.authorType" must be Person or Organization.');
      n.author = { '@type': t, name: oneLine(a.authorName) };
      setIf(n.author, 'url', genUrl(a.authorUrl, 'the author URL', false));
    }
    if (has(a.publisherName)) n.publisher = { '@type': 'Organization', name: oneLine(a.publisherName) };
    nodes.push(n);
  } else if (type === 'video') {
    const v = genObj(g.video, 'video') || {};
    if (!str(v.name)) die('Give the video\'s title ("generate.video.name").');
    const n = { '@context': 'https://schema.org', '@type': 'VideoObject', name: oneLine(v.name) };
    setIf(n, 'description', oneLine(str(v.description)));
    setIf(n, 'thumbnailUrl', genUrl(v.thumbnailUrl, 'the thumbnail URL ("video.thumbnailUrl")', false));
    if (has(v.uploadDate)) n.uploadDate = genDate(v.uploadDate, 'video.uploadDate', 'VideoObject', add, SRC.video);
    setIf(n, 'duration', genDuration(v.duration, 'video.duration'));
    setIf(n, 'contentUrl', genUrl(v.contentUrl, 'the video file URL ("video.contentUrl")', false));
    setIf(n, 'embedUrl', genUrl(v.embedUrl, 'the player URL ("video.embedUrl")', false));
    nodes.push(n);
  } else if (type === 'event') {
    const e = genObj(g.event, 'event') || {};
    if (!str(e.name)) die('Give the event\'s name ("generate.event.name").');
    if (!has(e.startDate)) die('Give the start date and time ("generate.event.startDate"), such as 2026-12-10T18:00-08:00.');
    const n = { '@context': 'https://schema.org', '@type': 'Event', name: oneLine(e.name) };
    setIf(n, 'description', oneLine(str(e.description)));
    n.startDate = genDate(e.startDate, 'event.startDate', 'Event', add, SRC.event);
    if (has(e.endDate)) n.endDate = genDate(e.endDate, 'event.endDate', 'Event', add, SRC.event);
    const addr = genAddress(e);
    const online = genUrl(e.onlineUrl, 'the online event URL ("event.onlineUrl")', false);
    if (!addr && !online) die('Give the venue\'s address (at least a city), or the online event\'s URL ("event.onlineUrl").', 'Google shows only events with a physical location; an online-only event still gets valid markup.');
    if (has(e.venueName) && !addr) die('event.venueName needs the venue\'s address.');
    const place = addr ? { '@type': 'Place' } : null;
    if (place) { setIf(place, 'name', oneLine(str(e.venueName))); place.address = addr; }
    const virt = online ? { '@type': 'VirtualLocation', url: online } : null;
    n.eventAttendanceMode = 'https://schema.org/' + (place && virt ? 'MixedEventAttendanceMode' : virt ? 'OnlineEventAttendanceMode' : 'OfflineEventAttendanceMode');
    n.eventStatus = 'https://schema.org/EventScheduled';
    n.location = place && virt ? [place, virt] : place || virt;
    setIf(n, 'image', genUrl(e.image, 'the event image URL', false));
    if (has(e.organizerName)) { n.organizer = { '@type': 'Organization', name: oneLine(e.organizerName) }; setIf(n.organizer, 'url', genUrl(e.organizerUrl, 'the organizer URL', false)); }
    else if (has(e.organizerUrl)) die('event.organizerUrl needs event.organizerName.');
    const price = genPrice(e.price, 'event.price');
    const cur = genCurrency(e.priceCurrency, 'event.priceCurrency');
    if (price === null && (cur || has(e.offerUrl))) die('event.priceCurrency and event.offerUrl go in the offer, so they need event.price (0 for a free event).');
    if (price !== null) {
      n.offers = { '@type': 'Offer', price, url: genUrl(e.offerUrl, 'the ticket or registration URL', false) || url };
      if (cur) n.offers.priceCurrency = cur;
      else if (+price > 0) add('improve', 'no-currency', 'Event', 'A price was given without a currency. Add priceCurrency, such as USD.', SRC.event);
    }
    nodes.push(n);
  } else if (type === 'localbusiness') {
    const b = genObj(g.localBusiness, 'localBusiness') || {};
    if (!str(b.name)) die('Give the business name ("generate.localBusiness.name").');
    const t = str(b.businessType) || 'LocalBusiness';
    if (!LOCAL_TYPES.includes(t)) die(`"localBusiness.businessType" must be one of ${LOCAL_TYPES.join(', ')}.`, 'Leave it out for LocalBusiness.');
    const addr = genAddress(b);
    if (!addr) die('Give the business address, at least a city ("generate.localBusiness.addressLocality").', 'Google requires the physical location. A business with no address customers visit is better marked up as an Organization (the home page type).');
    const n = { '@context': 'https://schema.org', '@type': t, name: oneLine(b.name), address: addr };
    setIf(n, 'description', oneLine(str(b.description)));
    setIf(n, 'telephone', oneLine(str(b.telephone)));
    setIf(n, 'url', genUrl(b.url, 'the business URL', false) || origin + '/');
    setIf(n, 'image', genUrl(b.image, 'the business image URL', false));
    setIf(n, 'priceRange', oneLine(str(b.priceRange)));
    nodes.push(n);
  } else if (type === 'profile') {
    const pr = genObj(g.profile, 'profile') || {};
    if (!str(pr.name)) die('Give the name of the person or organization ("generate.profile.name").');
    const et = { person: 'Person', organization: 'Organization' }[str(pr.entityType).toLowerCase() || 'person'];
    if (!et) die('"profile.entityType" must be Person or Organization.');
    if (et === 'Organization' && (has(pr.jobTitle) || has(pr.worksFor))) die('profile.jobTitle and profile.worksFor are for a Person.');
    const me = { '@type': et, name: oneLine(pr.name) };
    setIf(me, 'jobTitle', oneLine(str(pr.jobTitle)));
    setIf(me, 'description', oneLine(str(pr.description)));
    setIf(me, 'image', genUrl(pr.image, 'the profile image URL', false));
    setIf(me, 'url', genUrl(pr.url, 'the profile URL', false));
    if (has(pr.worksFor)) me.worksFor = { '@type': 'Organization', name: oneLine(pr.worksFor) };
    const same = genSameAs(pr.sameAs, 'generate.profile.sameAs');
    if (same.length) me.sameAs = same;
    const n = { '@context': 'https://schema.org', '@type': 'ProfilePage', mainEntity: me };
    ['dateCreated', 'dateModified'].forEach((k) => { if (has(pr[k])) n[k] = genDate(pr[k], 'profile.' + k, 'ProfilePage', add, SRC.profilePage); });
    nodes.push(n);
  } else if (type === 'jobposting') {
    const j = genObj(g.jobPosting, 'jobPosting') || {};
    if (!str(j.title)) die('Give the job title ("generate.jobPosting.title").', 'Google: the title only, with no codes, dates, salary or company name.');
    if (!str(j.description)) die('Give the full job description ("generate.jobPosting.description").', 'Google requires it, and it can\'t be the same as the title.');
    if (norm(j.description) === norm(j.title)) die('The job description can\'t be the same as the title (Google\'s job posting docs).');
    if (!has(j.datePosted)) die('Give the date the job was first posted ("generate.jobPosting.datePosted"), such as 2026-11-30.');
    if (!str(j.organizationName)) die('Give the hiring organization\'s name ("generate.jobPosting.organizationName").', 'Google: use "confidential" to hire anonymously.');
    genText(j.description, 'jobPosting.description');
    const n = { '@context': 'https://schema.org', '@type': 'JobPosting', title: oneLine(j.title), description: String(j.description).trim() };
    n.datePosted = genDate(j.datePosted, 'jobPosting.datePosted', 'JobPosting', add, SRC.jobPosting);
    if (has(j.validThrough)) n.validThrough = genDate(j.validThrough, 'jobPosting.validThrough', 'JobPosting', add, SRC.jobPosting);
    const types = genList(j.employmentType, 'jobPosting.employmentType', 8).map((t) => t.toUpperCase().replace(/[\s-]+/g, '_'));
    types.forEach((t) => { if (!EMPLOYMENT.includes(t)) die(`"jobPosting.employmentType" must be from ${EMPLOYMENT.join(', ')} (got "${t}").`); });
    if (types.length) n.employmentType = types.length === 1 ? types[0] : types;
    n.hiringOrganization = { '@type': 'Organization', name: oneLine(j.organizationName) };
    setIf(n.hiringOrganization, 'sameAs', genUrl(j.organizationUrl, 'the organization URL ("jobPosting.organizationUrl")', false));
    setIf(n.hiringOrganization, 'logo', genUrl(j.organizationLogo, 'the organization logo URL ("jobPosting.organizationLogo")', false));
    const remote = genBool(j.remote, 'jobPosting.remote');
    const addr = genAddress(j);
    if (addr && !has(addr.addressCountry)) die('A job location needs its country ("generate.jobPosting.addressCountry"); Google requires addressCountry.');
    const country = oneLine(str(j.applicantCountry));
    if (remote) {
      n.jobLocationType = 'TELECOMMUTE';
      if (country) n.applicantLocationRequirements = { '@type': 'Country', name: country };
      else if (!addr) die('A fully remote job needs the country applicants must be in ("jobPosting.applicantCountry"), or a job location.', 'Google waives jobLocation only for remote jobs that include applicantLocationRequirements.');
      add('info', 'job-remote', 'JobPosting', 'Marked as fully remote (TELECOMMUTE). Google: the description must also say the job is 100% remote; don\'t use it for occasional remote work.', SRC.jobPosting);
    } else {
      if (country) die('jobPosting.applicantCountry is for fully remote jobs; set "remote": true, or give the job location instead.');
      if (!addr) die('Give the job location, at least its country ("generate.jobPosting.addressCountry"), or set "remote": true.', 'Google requires jobLocation with addressCountry unless the job is fully remote.');
    }
    if (addr) n.jobLocation = { '@type': 'Place', address: addr };
    const lo = genPrice(j.salaryMin, 'jobPosting.salaryMin'), hi = genPrice(j.salaryMax, 'jobPosting.salaryMax');
    const scur = genCurrency(j.salaryCurrency, 'jobPosting.salaryCurrency'), unit = str(j.salaryUnit).toUpperCase();
    if (lo !== null || hi !== null) {
      if (!scur) die('A salary needs its currency ("jobPosting.salaryCurrency"), such as USD.');
      if (!SALARY_UNITS.includes(unit)) die(`A salary needs its unit ("jobPosting.salaryUnit"): one of ${SALARY_UNITS.join(', ')}.`);
      if (lo !== null && hi !== null && +hi < +lo) die('jobPosting.salaryMax is below salaryMin.');
      const q = { '@type': 'QuantitativeValue', unitText: unit };
      if (lo !== null && hi !== null && lo !== hi) { q.minValue = +lo; q.maxValue = +hi; } else q.value = +(lo !== null ? lo : hi);
      n.baseSalary = { '@type': 'MonetaryAmount', currency: scur, value: q };
      add('info', 'job-salary-visible', 'JobPosting', 'Google asks for the employer\'s actual salary, not an estimate, and for the same figure on the job page.', SRC.jobPosting);
    } else if (scur || unit) die('jobPosting.salaryCurrency and salaryUnit need salaryMin or salaryMax.');
    if (has(j.identifier)) n.identifier = { '@type': 'PropertyValue', name: n.hiringOrganization.name, value: oneLine(str(j.identifier)) };
    const da = genBool(j.directApply, 'jobPosting.directApply');
    if (da !== null) n.directApply = da;
    nodes.push(n);
  } else if (type === 'dataset') {
    const d = genObj(g.dataset, 'dataset') || {};
    if (!str(d.name)) die('Give the dataset\'s name ("generate.dataset.name").');
    const desc = oneLine(str(d.description));
    if (desc.length < 50 || desc.length > 5000) die(`The dataset description must be 50 to 5,000 characters (got ${desc.length}).`, 'Google requires a summary of that length.');
    const n = { '@context': 'https://schema.org', '@type': 'Dataset', name: oneLine(d.name), description: desc };
    n.url = genUrl(d.url, 'the dataset page URL ("dataset.url")', false) || url;
    setIf(n, 'license', genUrl(d.license, 'the license URL ("dataset.license")', false));
    if (has(d.creatorName)) {
      const ct = { person: 'Person', organization: 'Organization' }[str(d.creatorType).toLowerCase() || 'organization'];
      if (!ct) die('"dataset.creatorType" must be Person or Organization.');
      n.creator = { '@type': ct, name: oneLine(d.creatorName) };
      setIf(n.creator, 'url', genUrl(d.creatorUrl, 'the creator URL', false));
    } else if (has(d.creatorType) || has(d.creatorUrl)) die('dataset.creatorType and creatorUrl need dataset.creatorName.');
    const kw = genList(d.keywords, 'dataset.keywords', 30);
    if (kw.length) n.keywords = kw;
    const free = genBool(d.isAccessibleForFree, 'dataset.isAccessibleForFree');
    if (free !== null) n.isAccessibleForFree = free;
    setIf(n, 'temporalCoverage', oneLine(str(d.temporalCoverage)));
    setIf(n, 'version', oneLine(str(d.version)));
    setIf(n, 'identifier', oneLine(str(d.identifier)));
    if (d.downloads !== undefined && d.downloads !== null) {
      if (!Array.isArray(d.downloads) || d.downloads.length > 10) die('"dataset.downloads" must be a list of up to 10 { "contentUrl", "encodingFormat" } items.');
      const dl = d.downloads.map((x, i) => {
        if (!isObj(x) || Object.keys(x).some((k) => k !== 'contentUrl' && k !== 'encodingFormat')) die(`dataset.downloads[${i}] must be { "contentUrl", "encodingFormat" }.`);
        const o = { '@type': 'DataDownload', contentUrl: genUrl(x.contentUrl, `dataset.downloads[${i}].contentUrl`, true) };
        setIf(o, 'encodingFormat', oneLine(str(x.encodingFormat)));
        return o;
      });
      if (dl.length) n.distribution = dl.length === 1 ? dl[0] : dl;
    }
    nodes.push(n);
  } else if (type === 'courselist') {
    const c = genObj(g.courseList, 'courseList') || {};
    if (!str(c.providerName)) die('Give the course provider\'s name ("generate.courseList.providerName").', 'Google: "Each course must have valid name and provider properties."');
    if (!Array.isArray(c.courses) || c.courses.length < 3 || c.courses.length > 50) die('Give 3 to 50 courses ("generate.courseList.courses"), each { "name", "description", "url" }.', 'Google: "You must mark up at least three courses."');
    const provider = { '@type': 'Organization', name: oneLine(c.providerName) };
    setIf(provider, 'sameAs', genUrl(c.providerUrl, 'the provider URL ("courseList.providerUrl")', false));
    const seen = [];
    const items = c.courses.map((x, i) => {
      if (!isObj(x) || Object.keys(x).some((k) => !['name', 'description', 'url'].includes(k))) die(`courseList.courses[${i}] must be { "name", "description", "url" }.`);
      if (!str(x.name) || !str(x.description)) die(`courseList.courses[${i}] needs a name and a description (Google requires both).`);
      const u = genUrl(x.url, `courseList.courses[${i}].url`, true);
      if (seen.includes(u)) die(`courseList.courses[${i}].url repeats another course's URL; Google requires a unique URL for each.`);
      seen.push(u);
      return { '@type': 'ListItem', position: i + 1, item: { '@type': 'Course', url: u, name: oneLine(x.name), description: oneLine(x.description), provider } };
    });
    nodes.push({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: items });
    add('info', 'course-all-in-one', 'ItemList', 'Built as an all-in-one course list: every course is described on this page. Google also accepts a summary page that links to a page per course.', SRC.course);
  } else if (type === 'recipe') {
    const r = genObj(g.recipe, 'recipe') || {};
    if (!str(r.name)) die('Give the dish\'s name ("generate.recipe.name").');
    const img = genUrl(r.image, 'the dish image URL ("recipe.image")', false) || image;
    if (!img) die('Give an image of the finished dish ("generate.recipe.image"); Google requires one.');
    const n = { '@context': 'https://schema.org', '@type': 'Recipe', name: oneLine(r.name), image: img };
    setIf(n, 'description', oneLine(str(r.description)));
    if (has(r.authorName)) n.author = { '@type': 'Person', name: oneLine(r.authorName) };
    if (has(r.datePublished)) n.datePublished = genDate(r.datePublished, 'recipe.datePublished', 'Recipe', add, SRC.recipe);
    ['prepTime', 'cookTime', 'totalTime'].forEach((k) => setIf(n, k, genDuration(r[k], 'recipe.' + k)));
    setIf(n, 'recipeYield', oneLine(str(r.recipeYield)));
    setIf(n, 'recipeCategory', oneLine(str(r.recipeCategory)));
    setIf(n, 'recipeCuisine', oneLine(str(r.recipeCuisine)));
    const kw = genList(r.keywords, 'recipe.keywords', 30);
    if (kw.length) n.keywords = kw.join(', ');
    if (has(r.calories)) n.nutrition = { '@type': 'NutritionInformation', calories: oneLine(str(r.calories)) };
    const ing = genList(Array.isArray(r.ingredients) ? r.ingredients : r.ingredients === undefined ? undefined : String(r.ingredients).split(/\n/), 'recipe.ingredients', 100);
    if (ing.length) n.recipeIngredient = ing;
    const steps = genList(Array.isArray(r.instructions) ? r.instructions : r.instructions === undefined ? undefined : String(r.instructions).split(/\n/), 'recipe.instructions', 100);
    if (steps.length) n.recipeInstructions = steps.map((t) => ({ '@type': 'HowToStep', text: t }));
    const rt = genRating(r, 'Recipe', add, 'recipe');
    if (rt) n.aggregateRating = rt;
    nodes.push(n);
  }

  // ---- breadcrumbs, on any page type
  if (g.breadcrumbs !== undefined && g.breadcrumbs !== null) {
    if (!Array.isArray(g.breadcrumbs) || g.breadcrumbs.length > 10) die('"generate.breadcrumbs" must be a list of up to 10 { "name", "url" } items.');
    const items = g.breadcrumbs.map((b, i) => {
      if (!isObj(b) || Object.keys(b).some((k) => k !== 'name' && k !== 'url')) die(`breadcrumbs[${i}] must be { "name", "url" }.`);
      if (!str(genText(b.name, `breadcrumbs[${i}].name`))) die(`breadcrumbs[${i}] needs a name.`);
      const it = { '@type': 'ListItem', position: i + 1, name: oneLine(b.name) };
      const u = genUrl(b.url, `breadcrumbs[${i}].url`, false);
      if (u) it.item = u;
      return it;
    });
    if (items.length >= 2) nodes.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items });
    else if (items.length === 1) add('info', 'crumb-skipped', 'BreadcrumbList', 'One breadcrumb was given; Google asks for at least two, so no BreadcrumbList was generated.', SRC.breadcrumb);
  }

  // ---- meta tags
  const title = oneLine(str(g.title)), desc = oneLine(str(g.description)), site = oneLine(str(g.siteName));
  const ogType = type === 'article' ? 'article' : 'website';
  const meta = [];
  if (title) meta.push(`<title>${escText(title)}</title>`);
  else add('fix', 'no-title', 'meta', 'No title was given, so no <title> was generated. Every page needs one.', GSRC.titleLinks);
  if (desc) meta.push(`<meta name="description" content="${escAttr(desc)}">`);
  else add('improve', 'no-description', 'meta', 'No description was given, so no meta description was generated. Google: a good one "informs and interests users with a short, relevant summary of what a particular page is about."', GSRC.snippet);
  meta.push(`<link rel="canonical" href="${escAttr(url)}">`);
  if (title) meta.push(`<meta property="og:title" content="${escAttr(title)}">`);
  meta.push(`<meta property="og:type" content="${ogType}">`);
  meta.push(`<meta property="og:url" content="${escAttr(url)}">`);
  if (image) meta.push(`<meta property="og:image" content="${escAttr(image)}">`);
  else add('improve', 'no-og-image', 'meta', 'No share image was given, so links to this page will show without a picture. The Open Graph protocol counts og:image among its four required properties.', GSRC.ogp);
  if (desc) meta.push(`<meta property="og:description" content="${escAttr(desc)}">`);
  if (site) meta.push(`<meta property="og:site_name" content="${escAttr(site)}">`);
  meta.push(`<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`);
  add('info', 'twitter-card', 'meta', `The twitter:card tag is AAJ's addition, not from the sources cited here: it asks X for a ${image ? 'large-image' : 'small'} link card. Remove it if you don't need it.`, null);
  if (title && /^(home|profile)$/i.test(title)) add('improve', 'vague-title', 'meta', `"${title}" is a vague title. Google advises against vague descriptors such as "Home" or "Profile".`, GSRC.titleLinks);

  // ---- llms.txt
  let llmsTxt = null;
  if (g.llms !== undefined && g.llms !== null) {
    const l = genObj(g.llms, 'llms');
    let name = oneLine(str(l.name));
    if (!name) {
      name = site || (type === 'home' ? nodes[0].name : '');
      if (!name) die('Give the llms.txt name ("generate.llms.name") or a site name: its H1 is the only required section.', 'llmstxt.org: an H1 with the project or site name is "the only required section".');
      add('info', 'llms-default-name', 'llms.txt', `The llms.txt H1 was set to "${name}". It describes the whole site, so enter another name if that isn't right.`, GSRC.llms);
    }
    const L = ['# ' + mdText(name)];
    if (has(l.summary)) L.push('', '> ' + mdText(l.summary));
    if (has(l.details)) {
      const d = String(l.details).trim();
      if (/^\s*#/m.test(d)) die('llms.details can\'t contain headings (lines starting with #).', 'llmstxt.org: the details are "any type except headings"; put links in sections.');
      L.push('', d);
    }
    if (l.sections !== undefined && l.sections !== null) {
      if (!Array.isArray(l.sections) || l.sections.length > 20) die('"generate.llms.sections" must be a list of up to 20 { "title", "links" } items.');
      l.sections.forEach((sec, i) => {
        if (!isObj(sec) || !str(sec.title) || !Array.isArray(sec.links)) die(`llms.sections[${i}] needs a "title" and a "links" list.`);
        if (Object.keys(sec).some((k) => k !== 'title' && k !== 'links')) die(`llms.sections[${i}] takes only "title" and "links".`);
        if (!sec.links.length) die(`llms.sections[${i}] has no links.`);
        if (sec.links.length > 100) die(`llms.sections[${i}] has over 100 links.`);
        genText(sec.title, `llms.sections[${i}].title`);
        L.push('', '## ' + mdText(sec.title), '');
        sec.links.forEach((ln, j) => {
          const p = `llms.sections[${i}].links[${j}]`;
          if (!isObj(ln) || !str(ln.title) || !str(ln.url)) die(`${p} needs a "title" and a "url".`);
          if (Object.keys(ln).some((k) => !['title', 'url', 'note'].includes(k))) die(`${p} takes only "title", "url" and "note".`);
          genText(ln.title, p + '.title'); genText(ln.note, p + '.note');
          const u = genUrl(ln.url, p + '.url', true);
          if (/[()]/.test(u)) die(`${p}.url has a bracket, which breaks the markdown link.`);
          L.push(`- [${mdText(ln.title).replace(/[\[\]]/g, '')}](${u})` + (has(ln.note) ? ': ' + mdText(ln.note) : ''));
        });
      });
    }
    llmsTxt = L.join('\n') + '\n';
    add('info', 'llms-format', 'llms.txt', 'llms.txt is a proposed format, not a standard: an H1 with the site name (the only required section), an optional summary in a blockquote, then H2 sections of links. Save it at /llms.txt.', GSRC.llms);
    add('info', 'llms-google', 'llms.txt', 'Google says: "You don\'t need to create new machine readable files, AI text files, or markup to appear in these features" (AI Overviews and AI Mode). So llms.txt is optional, and not a lever for Google.', SRC.aiFeatures);
  }

  // ---- check what was generated, against the page text when given.
  // The page's own JSON-LD is taken out first, so only the generated markup is checked.
  const pageHtml = typeof g.html === 'string' && g.html.trim() ? g.html : '';
  const existing = pageHtml ? (pageHtml.match(LD_RE) || []).length : 0;
  if (existing) add('info', 'existing-jsonld', 'page', `The page already has ${existing} JSON-LD block${existing > 1 ? 's' : ''}. They were left out of these checks; replace them with the markup above, or check them on their own.`, SRC.policies);
  const htmlBlocks = nodes.map((n) => '<script type="application/ld+json">\n' + JSON.stringify(n, null, 2).replace(/</g, '\\u003c') + '\n<\/script>');
  let checked = null;
  if (nodes.length) {
    const cc = { jsonld: htmlBlocks.join('\n') };
    if (cfg.today !== undefined) cc.today = cfg.today;
    if (pageHtml) cc.html = pageHtml.replace(LD_RE, ' ');
    if (typeof g.visibleText === 'string' && g.visibleText.trim()) cc.visibleText = g.visibleText;
    if (type !== 'other') cc.pageType = type === 'home' ? 'organization' : type === 'courselist' ? 'course' : type;
    checked = check(cc);
    // Name each finding by the node it is about ("block 2" -> "BreadcrumbList").
    checked.findings.forEach((f) => {
      if (f.id === 'ai-features') return;
      const m = /^block (\d+)(.*)$/.exec(f.path);
      findings.push(m && nodes[+m[1] - 1] ? Object.assign({}, f, { path: nodes[+m[1] - 1]['@type'] + m[2] }) : f);
    });
  } else if (type === 'other') add('info', 'no-entity', 'JSON-LD', 'No main entity for an "other" page; only breadcrumbs (if given) are marked up.', SRC.policies);
  const pageText = pageHtml ? htmlToText(pageHtml) : typeof g.visibleText === 'string' ? g.visibleText : '';
  if (title && pageText.trim()) {
    const head = title.split(/\s[|\-–—:]\s/)[0];
    if (!visibleHas(norm(pageText), head)) add('improve', 'title-not-on-page', 'meta', `The start of the title ("${head}") isn't in the page text. AAJ's view: a title that matches the page's main heading is less likely to be rewritten.`, GSRC.titleLinks);
  }
  add('info', 'ai-features', '-', 'Google says there is "no special schema.org structured data" needed for AI Overviews or AI Mode, and lists "making sure your structured data matches the visible text on the page" among the fundamentals.', SRC.aiFeatures);

  const fixes = findings.filter((f) => f.level === 'fix').length;
  const verdict = fixes ? { level: 'fix', headline: 'Fix before publishing', body: `${fixes} issue${fixes > 1 ? 's' : ''} to fix before you add this to the page.` }
    : checked ? checked.verdict : { level: 'valid', headline: 'Generated', body: 'Meta tags generated; no JSON-LD for this page type.' };
  const order = { fix: 0, eligibility: 1, improve: 2, info: 3 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { mode: 'generate', pageType: type, url, jsonld: nodes, jsonldHtml: htmlBlocks.join('\n'), metaHtml: meta.join('\n'), llmsTxt,
    findings, verdict, visibleTextChecked: !!(checked && checked.visibleTextChecked), sources: GSRC };
}
/* aaj:core:end */

/* ─────────────────────────── rendering ─────────────────────────── */

function renderGenerate(r) {
  const L = ['', `AAJ - STRUCTURED DATA, META TAGS AND LLMS.TXT (${r.pageType} page)`, '-'.repeat(66), `  ${r.verdict.headline.toUpperCase()} - ${r.verdict.body}`];
  L.push('', 'JSON-LD (paste into the page <head>)', r.jsonldHtml || '  (none for this page type)');
  L.push('', 'META TAGS (paste into the page <head>)', r.metaHtml);
  if (r.llmsTxt !== null) L.push('', 'LLMS.TXT (save as /llms.txt)', r.llmsTxt.trimEnd());
  const sec = (lvl, title, mark) => {
    const rows = r.findings.filter((f) => f.level === lvl);
    if (!rows.length) return;
    L.push('', title);
    rows.forEach((f) => L.push(`  ${mark}  [${f.path}] ${f.text}\n       source: ${f.source || "AAJ's view"}`));
  };
  sec('fix', 'FIX', '!');
  sec('eligibility', 'RICH-RESULT ELIGIBILITY (Google requirements)', '*');
  sec('improve', 'IMPROVE', '-');
  sec('info', 'CONTEXT', 'i');
  return L.join('\n');
}

function render(r) {
  if (r.mode === 'generate') return renderGenerate(r);
  const L = [];
  L.push('');
  L.push(`AAJ - STRUCTURED DATA CHECK${r.pageType ? ' (' + r.pageType + ' page)' : ''}`);
  L.push('-'.repeat(66));
  L.push(`  ${r.verdict.headline.toUpperCase()} - ${r.verdict.body}`);
  L.push(`  Nodes found: ${r.found.map((f) => f.types.join('/')).join(', ') || 'none'}`);
  L.push(`  Checked: ${r.checked.map((c) => c.type + ' at ' + c.path).join('; ') || 'nothing'}   Visible text: ${r.visibleTextChecked ? 'compared' : 'not supplied'}`);
  const sec = (lvl, title, mark) => {
    const rows = r.findings.filter((f) => f.level === lvl);
    if (!rows.length) return;
    L.push('');
    L.push(title);
    rows.forEach((f) => L.push(`  ${mark}  [${f.path}] ${f.text}\n       source: ${f.source}`));
  };
  sec('fix', 'FIX', '!');
  sec('eligibility', 'RICH-RESULT ELIGIBILITY (Google requirements)', '*');
  sec('improve', 'IMPROVE (recommended)', '-');
  sec('info', 'CONTEXT', 'i');
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */

// Fictional example: an invented B2B SaaS pricing page. Not a real product.
const DEMO = {
  pageType: 'software',
  today: '2026-10-10',
  html: `<!doctype html><html><head><title>Ledgerline pricing</title>
<script type="application/ld+json">{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "Ledgerline",
  "applicationCategory": "BusinessApplication",
  "offers": { "@type": "Offer", "price": "49.00", "priceCurrency": "USD" },
  "aggregateRating": { "@type": "AggregateRating", "ratingValue": "4.8" }
}</script>
<script type="application/ld+json">{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://example.com/" },
    { "@type": "ListItem", "position": 2, "name": "Pricing" }
  ]
}</script></head>
<body><nav>Home / Pricing</nav><h1>Ledgerline pricing</h1>
<p>Month-end close for multi-entity finance teams. Team plan: $59 per month, billed annually.</p></body></html>`,
};

function main() {
  const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#![^\n]*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
  } else {
    cfg = DEMO;
    console.log('(no config - demo: a fictional SaaS pricing page whose markup shows a price and rating the page does not)');
  }
  try {
    console.log(render(check(cfg)));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { check, generate, htmlToText, extractLd, SRC };
