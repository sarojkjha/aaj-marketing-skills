#!/usr/bin/env node
/*
 * AAJ Structured Data for AI Search: JSON-LD checker
 * Part of the "structured-data-for-ai-search" Agent Skill.
 *
 * Checks the JSON-LD on one page against the type you say the page is:
 * Google Search Central's required and recommended properties for that type
 * (where Google documents it), schema.org's definitions (where Google does not),
 * dates and structure, and (when you supply the page's visible text) whether
 * the markup says anything the page does not show. Every finding names its source.
 *
 * Usage
 *   node schema-check.js                 # demo (also: --demo)
 *   node schema-check.js '<json-config>' # your own
 *   node schema-check.js --help
 *   One input only. An empty argument, a file name or an unknown flag stops with a
 *   message: the engine never answers a mistyped command with the demo.
 *
 * Config (JSON)
 *
 *   {
 *     "pageType": "software",      // software | product | organization | faq | howto | article | breadcrumb
 *                                  // | video | event | localbusiness | profile | jobposting | dataset | course | recipe
 *                                  // (aliases: saas, app, home, about, blog, post, faqpage, breadcrumblist...)
 *                                  // omit to check every node found
 *     "jsonld": { ... } | [ ... ] | "<json string>" | "<html with ld+json scripts>",
 *     "html": "<!doctype html>...",  // optional: the page HTML; ld+json AND visible text are read from it
 *     "visibleText": "...",          // optional: the page's visible text, if you have it without HTML
 *     "today": "2026-10-10"          // optional: the date the checks take as today (default: today's UTC date).
 *                                    // A date counts as future only when it is more than a day ahead, because
 *                                    // the page may be read a time zone ahead; the day after gets a note.
 *   }
 *
 * Generate: the fix step: build JSON-LD, meta tags and an llms.txt from your own facts,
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
 * Levels
 *   fix          the markup is broken, or says something the page does not show
 *   eligibility  valid markup, but missing a property Google requires for that rich result
 *   improve      a recommended property is missing
 *   info         context (e.g. a rich result Google no longer shows)
 *
 * How it reads a page (1.4.0)
 *   Types: a subtype counts as its parent, from schema.org release 30.1. A Bakery is a LocalBusiness and an
 *   OnlineStore is an Organization; Google asks for the most specific subtype of each.
 *   "@id": nodes that share an "@id" are joined, and {"@id": "..."} alone is read as the node it names (JSON-LD 1.1,
 *   section 3.3). A pointer to a node the page does not define is reported as that, once.
 *   Values: {"@value": "..."} is read as its text, a list of names passes when one is on the page, and a
 *   true-or-false property (directApply, isAccessibleForFree) counts as set when it is false.
 *   Page text: scripts, styles, templates, inline SVG, comments and elements marked hidden (the hidden attribute,
 *   aria-hidden="true", an inline display:none) are left out. HTML is read with a space at every tag and again
 *   with none at styling tags (b, em, span), and a value found either way counts as shown. Names are matched after decoding
 *   character references (&eacute;), in one Unicode form, and as a run of characters in scripts with no spaces
 *   between words (Chinese, Japanese, Thai, Lao, Khmer, Burmese). A price must show its decimals as written.
 *   Speed: the page is read in one pass, so time grows in step with its length, however broken the HTML.
 *   A block that is not JSON gets the line, the column and the reason in the engine's own words, the same in
 *   every browser and Node version.
 *
 * Sources are the pages opened on 2026-10-10: Google Search Central structured data
 * docs (software-app, product-snippet, review-snippet, organization, article,
 * breadcrumb, sd-policies, documentation changelog) and schema.org type
 * pages. Video, event, local business and profile page checks follow Google's docs for
 * those features, opened on 2026-11-25. Job posting, dataset, course list and recipe checks
 * follow Google's docs opened on 2026-11-30 (each last updated 2026-09-08). Generate mode adds pages opened on 2026-10-29: Google's site-names, title-link,
 * snippet and consolidate-duplicate-urls docs, ogp.me and llmstxt.org. The twitter:card
 * tag is AAJ's addition and is labelled so. Opened on 2026-12-08: schema.org's list of types, release 30.1
 * (its repository, data/releases/30.1); schema.org/price for the price format; JSON-LD 1.1 (W3C) for "@id";
 * and Google's guide "Optimizing your website for generative AI features on Google Search" (last updated
 * 2026-12-02), which replaced its AI features page that day. Google changes these pages; re-check the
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

/* aaj:core:begin: the JSON-LD checking core. If a browser tool ever embeds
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
  // Google folded its AI features page into this guide on 2026-12-02.
  aiGuide: 'https://developers.google.com/search/docs/fundamentals/ai-optimization-guide',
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
  sPrice: 'https://schema.org/price',
};
// Subtypes come from schema.org's own list of types, release 30.1 (data/releases/30.1 in its repository, read on
// 2026-12-08), so a Bakery counts as a LocalBusiness and an OnlineStore as an Organization. Google asks for "the most
// specific" subtype of Organization and of LocalBusiness. Left out on purpose: SocialMediaPosting and
// DiscussionForumPosting (Google documents forum posts as their own feature), and the Event subtypes that are not
// gatherings (broadcasts, deliveries, course instances and the superseded UserInteraction family).
const words = (s) => s.split(' ');
const LOCAL_TYPES = ['LocalBusiness'].concat(words('AccountingService AdultEntertainment AmusementPark AnimalShelter ArchiveOrganization ArtGallery Attorney Audiology AutoBodyShop AutoDealer AutoPartsStore AutoRental AutoRepair AutoWash AutomatedTeller AutomotiveBusiness Bakery BankOrCreditUnion BarOrPub BeautySalon BedAndBreakfast BikeStore BookStore BowlingAlley Brewery CafeOrCoffeeShop Campground Casino ChildCare ClothingStore ComedyClub CommunityHealth ComputerStore ConvenienceStore CovidTestingFacility DaySpa Dentist DepartmentStore Dermatology DietNutrition Distillery DryCleaningOrLaundry Electrician ElectronicsStore Emergency EmergencyService EmploymentAgency EntertainmentBusiness ExerciseGym FastFoodRestaurant FinancialService FireStation Florist FoodEstablishment FurnitureStore GardenStore GasStation GeneralContractor Geriatric GolfCourse GovernmentOffice GroceryStore Gynecologic HVACBusiness HairSalon HardwareStore HealthAndBeautyBusiness HealthClub HobbyShop HomeAndConstructionBusiness HomeGoodsStore Hospital Hostel Hotel HousePainter IceCreamShop IndividualPhysician InsuranceAgency InternetCafe JewelryStore LegalService Library LiquorStore Locksmith LodgingBusiness MedicalBusiness MedicalClinic MensClothingStore Midwifery MobilePhoneStore Motel MotorcycleDealer MotorcycleRepair MovieRentalStore MovieTheater MovingCompany MusicStore NailSalon NightClub Notary Nursing Obstetric OfficeEquipmentStore Oncologic Ophthalmology Optician Optometric Otolaryngologic OutletStore PawnShop Pediatric PetStore Pharmacy Physician PhysiciansOffice Physiotherapy PlasticSurgery Plumber Podiatric PoliceStation PostOffice PrimaryCare ProfessionalService Psychiatric PublicHealth PublicSwimmingPool RadioStation RealEstateAgent RecyclingCenter Resort Restaurant RoofingContractor SelfStorage ShoeStore ShoppingCenter SkiResort SportingGoodsStore SportsActivityLocation SportsClub StadiumOrArena Store TattooParlor TelevisionStation TennisComplex TireShop TouristInformationCenter ToyStore TravelAgency VacationRental WholesaleStore Winery'));
const ORG_TYPES = words('Airline CollegeOrUniversity Consortium Cooperative Corporation DanceGroup DiagnosticLab EducationalOrganization ElementarySchool FundingAgency FundingScheme GovernmentOrganization HighSchool LibrarySystem MedicalOrganization MiddleSchool MusicGroup NGO NewsMediaOrganization OnlineBusiness OnlineMarketplace OnlineStore PerformingGroup PoliticalParty Preschool Project ResearchOrganization ResearchProject School SearchRescueOrganization SportsOrganization SportsTeam TheaterGroup VeterinaryCare WorkersUnion');

// Page types and the schema.org @type values that satisfy them. The order matters: a node is checked as the first
// kind it fits, so the narrower kinds (a local business, a recipe) come before the wider ones they belong to.
const KINDS = {
  software: { label: 'SoftwareApplication', page: 'a software page', types: ['SoftwareApplication'].concat(words('MobileApplication OperatingSystem RuntimePlatform VideoGame WebApplication')) },
  product: { label: 'Product', page: 'a product page', types: ['Product'].concat(words('BusOrCoach Car DietarySupplement Drug IndividualProduct Motorcycle MotorizedBicycle ProductCollection ProductGroup ProductModel SomeProducts Vehicle')) },
  localbusiness: { label: 'LocalBusiness', page: 'a local business page', types: LOCAL_TYPES },
  organization: { label: 'Organization', page: 'an organization page', types: ['Organization'].concat(ORG_TYPES, LOCAL_TYPES) },
  faq: { label: 'FAQPage', page: 'an FAQ page', types: ['FAQPage'] },
  recipe: { label: 'Recipe', page: 'a recipe page', types: ['Recipe'] },
  howto: { label: 'HowTo', page: 'a how-to page', types: ['HowTo'] },
  article: { label: 'Article', page: 'an article page', types: ['Article'].concat(words('APIReference AdvertiserContentArticle AnalysisNewsArticle AskPublicNewsArticle BackgroundNewsArticle BlogPosting LiveBlogPosting MedicalScholarlyArticle NewsArticle OpinionNewsArticle Report ReportageNewsArticle ReviewNewsArticle SatiricalArticle ScholarlyArticle TechArticle')) },
  breadcrumb: { label: 'BreadcrumbList', page: 'a breadcrumb page', types: ['BreadcrumbList'] },
  video: { label: 'VideoObject', page: 'a video page', types: ['VideoObject'].concat(words('VideoObjectSnapshot')) },
  event: { label: 'Event', page: 'an event page', types: ['Event'].concat(words('BusinessEvent ChildrensEvent ComedyEvent ConferenceEvent DanceEvent EducationEvent EventSeries ExhibitionEvent Festival FoodEvent Hackathon LiteraryEvent MusicEvent PerformingArtsEvent SaleEvent ScreeningEvent SocialEvent SportsEvent TheaterEvent VisualArtsEvent')) },
  profile: { label: 'ProfilePage', page: 'a profile page', types: ['ProfilePage'] },
  jobposting: { label: 'JobPosting', page: 'a job posting page', types: ['JobPosting'] },
  dataset: { label: 'Dataset', page: 'a dataset page', types: ['Dataset'].concat(words('CompleteDataFeed DataFeed')) },
  course: { label: 'Course', page: 'a course page', types: ['Course'] },
};
const KIND_ORDER = Object.keys(KINDS);
const KIND_SETS = {};
KIND_ORDER.forEach((k) => { KIND_SETS[k] = new Set(KINDS[k].types); });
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
// A key the object itself holds, so a page type called "constructor" does not find Object's own.
const own = (o, k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
// The text of a JSON-LD value: a string, a number, or a value object such as {"@value": "Ledgerline", "@language": "en"}.
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v)
  : isObj(v) && (typeof v['@value'] === 'string' || typeof v['@value'] === 'number') ? str(v['@value']) : '');
const texts = (v) => list(v).map(str).filter(Boolean);
const has = (v) => (Array.isArray(v) ? v.length > 0 : isObj(v) ? Object.keys(v).length > 0 : str(v) !== '');
// For a property that is true or false by nature: "directApply": false is set, not missing.
const isSet = (v) => typeof v === 'boolean' || has(v);
// Someone else's text on one line, for a message: control characters and runs of spaces become one space, long text is cut.
function clip(v, max) {
  const m = max || 80, s = String(v).slice(0, 20000).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return s.length <= m ? s : Array.from(s.slice(0, m * 2)).slice(0, m).join('').trimEnd() + '…';
}
const quote = (v, max) => { const t = clip(texts(v)[0] || '', max); return t ? '"' + t + '"' : '(no readable text)'; };
// What a wrong value is, in words, without printing an object.
const what = (v) => (v === null || v === undefined ? 'nothing' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object'
  : typeof v === 'string' ? (v.trim() ? quote(v, 40) : 'empty text') : String(v));
// A value as a message shows it: its text in quotes, or what it is when it is not text.
const shown = (v, max) => (str(v) ? quote(v, max) : '(' + what(v) + ')');
// A URL given as text, or as {"@id": "…"} or {"url": "…"}.
const urlOf = (v) => str(v) || (isObj(v) ? str(v['@id']) || str(v.url) || str(v.contentUrl) : '');
// {"@id": "…"} and nothing else: a pointer to a node this page does not define.
const isRef = (v) => isObj(v) && typeof v['@id'] === 'string' && Object.keys(v).length === 1;
const refNote = (v) => (isRef(v) ? ` It points to "@id" ${quote(v['@id'], 100)}, which this page does not define.` : '');
// A list position: a whole number, or text that is one.
const posOf = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : null) : typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : null);
const typesOf = (n) => list(isObj(n) ? n['@type'] : undefined).filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().replace(/^https?:\/\/schema\.org\//, ''));
const isType = (n, kind) => typesOf(n).some((t) => KIND_SETS[kind].has(t) || (kind === 'organization' && /Organization$/.test(t)));

// Named character references: Latin-1 (U+00A0 to U+00FF, in order), Greek (from U+0391 and U+03B1, in order), Latin
// Extended, Cyrillic and the common typographic ones. "Caf&eacute;" on the page must read as "Café", or the name looks missing.
const ENTITY = (() => {
  const m = Object.create(null);
  words('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').forEach((n, i) => { m[n] = 160 + i; });
  words('Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega').forEach((n, i) => { if (n !== '-') m[n] = 913 + i; });
  words('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega').forEach((n, i) => { m[n] = 945 + i; });
  const more = { quot: 34, amp: 38, apos: 39, lt: 60, gt: 62, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732,
    ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218,
    ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249,
    rsaquo: 8250, euro: 8364, trade: 8482, larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, minus: 8722 };
  Object.keys(more).forEach((k) => { m[k] = more[k]; });
  // Latin Extended and Cyrillic letters, as name:code in base 36, from the HTML standard's list of named character references.
  words('Amacr:74 amacr:75 Abreve:76 abreve:77 Aogon:78 aogon:79 Cacute:7a cacute:7b Ccirc:7c ccirc:7d Cdot:7e cdot:7f Ccaron:7g ccaron:7h Dcaron:7i dcaron:7j Dstrok:7k dstrok:7l Emacr:7m emacr:7n Edot:7q edot:7r Eogon:7s eogon:7t Ecaron:7u ecaron:7v Gcirc:7w gcirc:7x Gbreve:7y gbreve:7z Gdot:80 gdot:81 Gcedil:82 Hcirc:84 hcirc:85 Hstrok:86 hstrok:87 Itilde:88 itilde:89 Imacr:8a imacr:8b Iogon:8e iogon:8f Idot:8g imath:8h inodot:8h IJlig:8i ijlig:8j Jcirc:8k jcirc:8l Kcedil:8m kcedil:8n kgreen:8o Lacute:8p lacute:8q Lcedil:8r lcedil:8s Lcaron:8t lcaron:8u Lmidot:8v lmidot:8w Lstrok:8x lstrok:8y Nacute:8z nacute:90 Ncedil:91 ncedil:92 Ncaron:93 ncaron:94 napos:95 ENG:96 eng:97 Omacr:98 omacr:99 Odblac:9c odblac:9d OElig:9e oelig:9f Racute:9g racute:9h Rcedil:9i rcedil:9j Rcaron:9k rcaron:9l Sacute:9m sacute:9n Scirc:9o scirc:9p Scedil:9q scedil:9r Scaron:9s scaron:9t Tcedil:9u tcedil:9v Tcaron:9w tcaron:9x Tstrok:9y tstrok:9z Utilde:a0 utilde:a1 Umacr:a2 umacr:a3 Ubreve:a4 ubreve:a5 Uring:a6 uring:a7 Udblac:a8 udblac:a9 Uogon:aa uogon:ab Wcirc:ac wcirc:ad Ycirc:ae ycirc:af Yuml:ag Zacute:ah zacute:ai Zdot:aj zdot:ak Zcaron:al zcaron:am fnof:b6 imped:c5 gacute:dx jmath:fr IOcy:sh DJcy:si GJcy:sj Jukcy:sk DScy:sl Iukcy:sm YIcy:sn Jsercy:so LJcy:sp NJcy:sq TSHcy:sr KJcy:ss Ubrcy:su DZcy:sv Acy:sw Bcy:sx Vcy:sy Gcy:sz Dcy:t0 IEcy:t1 ZHcy:t2 Zcy:t3 Icy:t4 Jcy:t5 Kcy:t6 Lcy:t7 Mcy:t8 Ncy:t9 Ocy:ta Pcy:tb Rcy:tc Scy:td Tcy:te Ucy:tf Fcy:tg KHcy:th TScy:ti CHcy:tj SHcy:tk SHCHcy:tl HARDcy:tm Ycy:tn SOFTcy:to Ecy:tp YUcy:tq YAcy:tr acy:ts bcy:tt vcy:tu gcy:tv dcy:tw iecy:tx zhcy:ty zcy:tz icy:u0 jcy:u1 kcy:u2 lcy:u3 mcy:u4 ncy:u5 ocy:u6 pcy:u7 rcy:u8 scy:u9 tcy:ua ucy:ub fcy:uc khcy:ud tscy:ue chcy:uf shcy:ug shchcy:uh hardcy:ui ycy:uj softcy:uk ecy:ul yucy:um yacy:un iocy:up djcy:uq gjcy:ur jukcy:us dscy:ut iukcy:uu yicy:uv jsercy:uw ljcy:ux njcy:uy tshcy:uz kjcy:v0 ubrcy:v2 dzcy:v3').forEach((e) => { const k = e.split(':'); m[k[0]] = parseInt(k[1], 36); });
  return m;
})();
// One pass, so "&amp;lt;" becomes "&lt;" and stops there. A name this table lacks is a symbol far more often than a letter: a space.
function decodeEntities(s) {
  return String(s).replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g, (whole, e) => {
    let cp;
    if (e[0] === '#') cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    else cp = ENTITY[e] !== undefined ? ENTITY[e] : /^(AMP|LT|GT|QUOT|NBSP|COPY|REG)$/.test(e) ? ENTITY[e.toLowerCase()] : undefined;
    return cp !== undefined && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ' ';
  });
}
// Tag-like runs ("<" to ">") become a space, in one pass: once no ">" is left, the rest is plain text.
function stripTags(text) {
  const s = String(text), out = [];
  let i = 0;
  for (;;) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s[lt + 1] === '>') { out.push(s.slice(i, lt + 2)); i = lt + 2; continue; }
    const gt = s.indexOf('>', lt + 2);
    if (gt < 0) break;
    out.push(s.slice(i, lt), ' ');
    i = gt + 1;
  }
  out.push(s.slice(i));
  return out.join('');
}
const VOID_TAGS = new Set(words('area base br col embed hr img input link meta param source track wbr'));
// Tags that style part of a word. Links are not among them: two links side by side are two items.
const INLINE_TAGS = new Set(words('b bdi bdo del em font i ins mark s small span strong sub sup u wbr'));
const UNSEEN_TAGS = new Set(words('script style noscript template svg'));
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
// One tag, read the way a browser reads it: a quote counts only where an attribute value starts. null when it never closes.
function readTag(s, lt) {
  const n = s.length;
  let i = lt + 1, closing = false, hidden = false, selfClosing = false, type = '';
  if (s[i] === '/') { closing = true; i++; }
  const from = i;
  while (i < n && s[i] !== '>' && s[i] !== '/' && !isSpace(s[i])) i++;
  const name = s.slice(from, i).toLowerCase();
  for (;;) {
    while (i < n && (isSpace(s[i]) || s[i] === '/')) { selfClosing = s[i] === '/' || (selfClosing && isSpace(s[i])); i++; }
    if (i >= n) return null;
    if (s[i] === '>') return { end: i + 1, name, closing, selfClosing, hidden, type };
    selfClosing = false;
    let a = i;
    if (s[i] === '=') i++;
    while (i < n && s[i] !== '=' && s[i] !== '>' && s[i] !== '/' && !isSpace(s[i])) i++;
    const attr = s.slice(a, i).toLowerCase();
    while (i < n && isSpace(s[i])) i++;
    let value = '';
    if (s[i] === '=') {
      i++;
      while (i < n && isSpace(s[i])) i++;
      if (i >= n) return null;
      if (s[i] === '"' || s[i] === "'") {
        const e = s.indexOf(s[i], i + 1);
        if (e < 0) return null;
        value = s.slice(i + 1, e); i = e + 1;
      } else { a = i; while (i < n && s[i] !== '>' && !isSpace(s[i])) i++; value = s.slice(a, i); }
    }
    if (attr === 'hidden' || (attr === 'aria-hidden' && value.trim().toLowerCase() === 'true') || (attr === 'style' && /display\s*:\s*none/i.test(value))) hidden = true;
    if (attr === 'type') type = value.trim().toLowerCase();
  }
}
// A tag whose quotes never close: end it at the next ">", as the old pattern did. null when no ">" is left.
function looseTag(s, lt) {
  const gt = s.indexOf('>', lt + 1);
  if (gt < 0) return null;
  const m = /^<(\/?)([^\s/>]*)/.exec(s.slice(lt, lt + 40));
  return { end: gt + 1, name: m[2].toLowerCase(), closing: !!m[1], selfClosing: s[gt - 1] === '/', hidden: false, type: '' };
}
const BLOCKS = new Set(words('address article aside blockquote body details dialog div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup html li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul'));
const CELL_ENDS = new Set(words('td th tr tbody thead tfoot'));
// Inside these, a new <li> or <p> starts fresh: it does not close one that is open further out.
const BARRIERS = new Set(words('table td th caption ul ol button object template'));
// What a browser closes by itself when the next tag opens: a <p> at any block, an <li> at the next <li>, a link at the next link.
const CLOSED_BY = { p: BLOCKS, li: new Set(['li']), dt: new Set(['dt', 'dd']), dd: new Set(['dt', 'dd']), option: new Set(['option', 'optgroup']),
  tr: new Set(words('tr tbody thead tfoot')), td: CELL_ENDS, th: CELL_ENDS, a: new Set(['a']), button: new Set(['button']) };
// Past the end of a hidden element that opened just before "from". It keeps the list of elements open inside it, so
// the close tag that ends it is its own, and it ends early where a browser would end it: at a tag that closes it by
// itself, or at the close tag of a block outside it. A script or style ends at its own close tag, whatever is inside.
// With no end at all, the rest of the page is inside it.
function skipElement(s, from, name) {
  if (name === 'script' || name === 'style') {
    const close = name === 'script' ? /<\/script[\s/>]/gi : /<\/style[\s/>]/gi;
    close.lastIndex = from;
    const m = close.exec(s);
    if (!m) return s.length;
    const gt = s.indexOf('>', m.index);
    return gt < 0 ? s.length : gt + 1;
  }
  const open = [name];
  let i = from;
  for (;;) {
    const lt = s.indexOf('<', i);
    if (lt < 0) return s.length;
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); if (e < 0) return s.length; i = e + 3; continue; }
    const c = s.charCodeAt(lt + 1) | 32;
    if (!((c >= 97 && c <= 122) || s[lt + 1] === '/')) { i = lt + 1; continue; }
    const t = readTag(s, lt) || looseTag(s, lt);
    if (!t) return s.length;
    if (t.closing) {
      const at = open.lastIndexOf(t.name);
      if (at >= 0) { open.length = at; if (!open.length) return t.end; }
      else if (BLOCKS.has(t.name)) return lt;
      i = t.end;
      continue;
    }
    for (let k = open.length - 1; k >= 0; k--) {
      const closes = own(CLOSED_BY, open[k]);
      if (closes && closes.has(t.name)) { open.length = k; break; }
      if (BARRIERS.has(open[k])) break;
    }
    if (!open.length) return lt;
    i = t.end;
    if (t.name === 'script' || t.name === 'style') { i = skipElement(s, i, t.name); continue; }
    if (!t.selfClosing && !VOID_TAGS.has(t.name) && open.length < 128) open.push(t.name);
  }
}
// The text a reader sees: no scripts, styles, templates, inline SVG or comments, and no element marked hidden
// (the hidden attribute, aria-hidden="true", or an inline display:none). CSS classes that hide things are not read.
// Every tag becomes a space; with "tight", styling tags (b, em, span…) leave none, so "Ledger<b>line</b>" reads as one word.
// The work is one pass: a page of any size, however broken, takes time in step with its length.
function htmlToText(html, tight) {
  const s = String(html), n = s.length, out = [];
  let i = 0;
  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out.push(s.slice(i)); break; }
    out.push(s.slice(i, lt));
    const next = s[lt + 1], c = s.charCodeAt(lt + 1) | 32;
    if (next === '!' || next === '?') {
      const comment = s.startsWith('<!--', lt), e = comment ? s.indexOf('-->', lt + 4) : s.indexOf('>', lt + 2);
      if (e < 0) { if (!comment) out.push(s.slice(lt)); break; }   // an unclosed comment hides the rest, as in a browser
      out.push(' '); i = e + (comment ? 3 : 1);
      continue;
    }
    if (!((c >= 97 && c <= 122) || next === '/')) { out.push('<'); i = lt + 1; continue; }
    const t = readTag(s, lt) || looseTag(s, lt);
    if (!t) { out.push(s.slice(lt)); break; }
    i = t.end;
    if (!(tight && INLINE_TAGS.has(t.name))) out.push(' ');
    if (!t.closing && !t.selfClosing && !VOID_TAGS.has(t.name) && (UNSEEN_TAGS.has(t.name) || t.hidden)) i = skipElement(s, i, t.name);
  }
  return decodeEntities(out.join(''));
}
// The contents of every <script type="application/ld+json">, in one pass.
function extractLd(html) {
  const s = String(html), out = [], open = /<script[\s/>]/gi;
  let m;
  while ((m = open.exec(s))) {
    const t = readTag(s, m.index) || looseTag(s, m.index);
    if (!t) break;
    const close = /<\/script[\s/>]/gi;
    close.lastIndex = t.end;
    const c = close.exec(s);
    if (!c) break;   // an unclosed script swallows the rest of the page
    if (/^application\/ld\+json(\s*;.*)?$/.test(t.type)) out.push(s.slice(t.end, c.index));
    const gt = s.indexOf('>', c.index);
    open.lastIndex = gt < 0 ? s.length : gt + 1;
  }
  return out;
}
// Scripts with no spaces between words: a name is looked for as a run of characters, not as whole words.
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// One Unicode form, lower case; letters, digits and their combining marks are kept, everything else is a space.
function normText(s) {
  return String(s).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}
const norm = (s) => normText(decodeEntities(stripTags(s)));
// The page's text, ready to search: padded, so a whole-word match is one includes(). HTML is read twice, once with a
// space at every tag and once with none at styling tags, because "Ledger<b>line</b>" and "<span>$59</span><span>a month</span>"
// each read right only one way. A value on the page in either reading counts as shown. null when there is no page text.
function haystack(html, visibleText) {
  const parts = [];
  if (html) {
    const spaced = normText(htmlToText(html)), tight = normText(htmlToText(html, true));
    parts.push(spaced);
    if (tight !== spaced) parts.push(tight);
  }
  if (visibleText) parts.push(norm(visibleText));
  return parts.length ? ' ' + parts.join(' ') + ' ' : null;
}
function visibleHas(hay, value, maxChars) {
  const vals = texts(value);
  if (!vals.length) return true;
  return vals.some((raw) => {
    let v = norm(raw);
    if (!v) return true;
    if (maxChars && v.length > maxChars) v = v.slice(0, maxChars).replace(/\s\S*$/, '');
    return NO_SPACE_SCRIPT.test(v) ? hay.includes(v) : hay.includes(' ' + v + ' ');
  });
}
const isPlainNumber = (p) => /^\d+(\.\d+)?$/.test(str(p));
// Is this amount on the page? Decimals must be there as written (59.99 is not shown by "59"); thousands may be
// grouped the Western way (1,299) or the Indian way (1,29,999), with any separator.
function priceVisible(hay, price) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(str(price).replace(/,/g, ''));
  if (!m) return true;
  const whole = m[1].replace(/^0+(?=\d)/, ''), dec = (m[2] || '').replace(/0+$/, '');
  const wholes = [whole, whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')];
  if (whole.length > 5) wholes.push(whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ' ') + ' ' + whole.slice(-3));
  if (!dec) return whole === '0' ? /\bfree\b|\b0\b/.test(hay) : wholes.some((w) => hay.includes(' ' + w + ' '));
  const tails = dec.length < 2 ? [dec + '0', dec] : [dec];
  return wholes.some((w) => tails.some((t) => hay.includes(' ' + w + ' ' + t + ' ')));
}
function parseIsoDate(v) {
  const s = str(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
const DAY = 86400000;
const ymd = (d) => d.toISOString().slice(0, 10);
// A date and time as one moment. Two values are compared this way only when both carry a zone or neither does.
function moment(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(str(v));
  if (!m || !parseIsoDate(v)) return null;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7] && m[7] !== 'Z') t -= (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(-2)) * 60000;
  return { t, zoned: !!m[7] };
}
// "today" is one calendar date, but the page may be read a time zone ahead of it. So only a date more than a day
// ahead is surely in the future; the day after gets a note, never a fix.
function checkFuture(add, path, key, raw, d, today) {
  const ahead = Math.round((d - today) / DAY);
  if (ahead > 1) add('fix', 'date-future', path, `${key} (${clip(str(raw), 40)}) is in the future.`, SRC.policies);
  else if (ahead === 1) add('info', 'date-tomorrow', path, `${key} (${clip(str(raw), 40)}) is the day after ${ymd(today)}, the date this check took as today. That is right only where the day has already turned.`, SRC.policies);
}

// Where a JSON-LD block stops being JSON, in the engine's own words, so the message is the same in every browser and
// every version of Node. null when no fault is found.
function jsonFault(text) {
  const s = String(text), n = s.length;
  let i = 0;
  const at = (whatIsWrong) => {
    let line = 1, col = 1;
    for (let k = 0; k < i && k < n; k++) { if (s[k] === '\n') { line++; col = 1; } else col++; }
    return `line ${line}, column ${col}: ${whatIsWrong}`;
  };
  const seen = () => (i >= n ? 'the end' : s[i] === '"' ? 'a double quote' : `"${clip(s.slice(i, i + 12), 12)}"`);
  const odd = () => {
    const c = s[i];
    if (c === "'") return at('single quotes; JSON needs double quotes');
    if (c === '\u201c' || c === '\u201d' || c === '\u2018' || c === '\u2019') return at('curly quotes; JSON needs straight double quotes');
    if (c === '/') return at('a comment; JSON has none');
    if (c === '<') return at('HTML inside the block');
    if (c === '\ufeff') return at('an invisible byte-order mark; delete it');
    return null;
  };
  const string = () => {
    const start = i;
    for (i++; i < n; i++) {
      const c = s[i];
      if (c === '"') { i++; return null; }
      if (c < ' ') return at('a line break or tab inside text; write it as \\n or \\t');
      if (c === '\\') {
        const e = s[i + 1];
        if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) return at('a \\u escape without four hex digits'); i += 5; }
        else if (e === undefined || !'"\\/bfnrt'.includes(e)) return at('a backslash that escapes nothing; write \\\\ for a backslash');
        else i++;
      }
    }
    i = start;
    return at('text that is never closed with a double quote');
  };
  const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const stack = [];
  let expect = 'value', afterComma = false;
  for (;;) {
    while (i < n && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r')) i++;
    if (expect === 'done') return i >= n ? null : odd() || at(`more text after the JSON ends (${seen()})`);
    if (i >= n) return at('the block ends early');
    const c = s[i], top = stack[stack.length - 1];
    let closed = false;
    if (expect === 'value' || expect === 'first') {
      if (c === ']' && expect === 'first') { stack.pop(); i++; closed = true; }
      else if ((c === ']' || c === '}') && afterComma) return at(`a comma before "${c}"; JSON allows none after the last item`);
      else if (c === '{') { stack.push('{'); i++; expect = 'key1'; continue; }
      else if (c === '[') { stack.push('['); i++; expect = 'first'; continue; }
      else if (c === '"') { const f = string(); if (f) return f; closed = true; }
      else if (c === '-' || (c >= '0' && c <= '9')) { NUM.lastIndex = i; const m = NUM.exec(s); if (!m) return at('a number that is not written as JSON allows'); i += m[0].length; closed = true; }
      else if (s.startsWith('true', i)) { i += 4; closed = true; }
      else if (s.startsWith('false', i)) { i += 5; closed = true; }
      else if (s.startsWith('null', i)) { i += 4; closed = true; }
      else return odd() || at(`a value was expected, found ${seen()}; text needs double quotes`);
    } else if (expect === 'key1' || expect === 'key') {
      if (c === '}' && expect === 'key1') { stack.pop(); i++; closed = true; }
      else if (c === '}') return at('a comma before "}"; JSON allows none after the last item');
      else if (c === '"') { const f = string(); if (f) return f; expect = 'colon'; continue; }
      else return odd() || at(`a property name in double quotes was expected, found ${seen()}`);
    } else if (expect === 'colon') {
      if (c !== ':') return odd() || at(`":" was expected after the property name, found ${seen()}`);
      i++; expect = 'value'; afterComma = false;
      continue;
    } else {   // after a value, inside an object or a list
      const end = top === '{' ? '}' : ']';
      if (c === ',') { i++; expect = top === '{' ? 'key' : 'value'; afterComma = true; continue; }
      if (c !== end) return odd() || at(`"," or "${end}" was expected, found ${seen()}; a double quote inside text must be written \\"`);
      stack.pop(); i++; closed = true;
    }
    if (closed) { afterComma = false; expect = stack.length ? 'next' : 'done'; }
  }
}

// Nodes that share an "@id" are one node in JSON-LD, and {"@id": "…"} alone points at it (JSON-LD 1.1, section 3.3,
// Node Identifiers). This joins them without touching the input: every object gets a view in which each reference
// is replaced by the node it names. WordPress SEO plugins write whole pages this way.
function linker(parsed) {
  const defs = new Map(), seen = new Set(), queue = parsed.slice();
  for (let h = 0; h < queue.length; h++) {
    const x = queue[h];
    if (x === null || typeof x !== 'object' || seen.has(x)) continue;
    seen.add(x);
    if (Array.isArray(x)) { for (let k = 0; k < x.length; k++) queue.push(x[k]); continue; }
    const keys = Object.keys(x), id = x['@id'];
    if (typeof id === 'string' && id && keys.length > 1) { if (!defs.has(id)) defs.set(id, []); defs.get(id).push(x); }
    for (let k = 0; k < keys.length; k++) queue.push(x[keys[k]]);
  }
  const merged = new Map();
  defs.forEach((group, id) => {
    if (group.length === 1) { merged.set(id, group[0]); return; }
    const m = Object.create(null);
    group.forEach((o) => Object.keys(o).forEach((k) => {
      if (!(k in m)) m[k] = o[k];
      else if (k === '@type') m[k] = Array.from(new Set(list(m[k]).concat(list(o[k]))));
    }));
    merged.set(id, m);
  });
  const views = new Map(), work = [];
  const viewOf = (o) => {
    const id = o['@id'], t = typeof id === 'string' && merged.has(id) ? merged.get(id) : o;
    let v = views.get(t);
    if (!v) { v = Object.create(null); views.set(t, v); work.push([t, v]); }
    return v;
  };
  const map = (x, depth) => (Array.isArray(x) ? (depth > 6 ? [] : x.map((y) => map(y, depth + 1))) : isObj(x) ? viewOf(x) : x);
  return (o) => {
    const v = viewOf(o);
    while (work.length) { const pair = work.pop(); Object.keys(pair[0]).forEach((k) => { pair[1][k] = map(pair[0][k], 0); }); }
    return v;
  };
}

function collectNodes(blocks, findings) {
  const raw = [], parsed = [];
  blocks.forEach((b, bi) => {
    let data = b;
    if (typeof b === 'string') {
      try { data = JSON.parse(b); }
      catch (e) {
        const where = jsonFault(b);
        findings.push({ level: 'fix', id: 'parse-error', path: `block ${bi + 1}`, text: `JSON-LD block ${bi + 1} is not valid JSON${where ? ' (' + where + ')' : ''}. Search engines skip a block they cannot parse.`, source: SRC.policies });
        return;
      }
    }
    parsed.push(data);
    list(data).forEach((top, ti) => {
      if (!isObj(top)) return;
      const ctx = top['@context'];
      const ctxOk = list(ctx).some((c) => (typeof c === 'string' && /^https?:\/\/schema\.org\/?$/.test(c.trim())) || (isObj(c) && /^https?:\/\/schema\.org\/?$/.test(str(c['@vocab']))));
      const graph = top['@graph'] === undefined || top['@graph'] === null ? null : list(top['@graph']);
      if (!ctxOk) findings.push({ level: 'fix', id: 'context', path: `block ${bi + 1}`, text: `Block ${bi + 1} has no schema.org "@context" (found ${what(ctx)}). Set "@context": "https://schema.org".`, source: SRC.policies });
      const members = graph ? graph : [top];
      members.forEach((n, ni) => {
        if (!isObj(n)) return;
        const path = graph ? `block ${bi + 1} @graph[${ni}]` : `block ${bi + 1}${Array.isArray(data) ? `[${ti}]` : ''}`;
        const notText = list(n['@type']).filter((t) => typeof t !== 'string' || !t.trim());
        if (notText.length) findings.push({ level: 'fix', id: 'type-not-text', path, text: `${path} has an "@type" that is not text (found ${what(notText[0])}). Write it as text, such as "Product".`, source: SRC.policies });
        if (!typesOf(n).length) {
          if (!notText.length) findings.push({ level: 'fix', id: 'no-type', path, text: `${path} has no "@type", so nothing can tell what it describes.`, source: SRC.policies });
          return;
        }
        raw.push({ node: n, path });
      });
    });
  });
  // Each node once, with its "@id" links joined: two blocks that describe the same "@id" are one node.
  const view = linker(parsed), nodes = [], have = new Set();
  raw.forEach((x) => { const v = view(x.node); if (!have.has(v)) { have.add(v); nodes.push({ node: v, path: x.path }); } });
  return { nodes, have };
}

function checkRating(n, path, add, textNorm) {
  if (has(n.aggregateRating)) {
    const ar = isObj(n.aggregateRating) ? n.aggregateRating : {};
    if (!has(ar.ratingValue)) add('fix', 'rating-no-value', `${path}.aggregateRating`, 'aggregateRating has no ratingValue. Google\'s review snippet docs require it.', SRC.review);
    if (!has(ar.ratingCount) && !has(ar.reviewCount)) add('fix', 'rating-no-count', `${path}.aggregateRating`, 'aggregateRating needs ratingCount or reviewCount (Google: "At least one of ratingCount or reviewCount is required").', SRC.review);
    if (textNorm !== null && has(ar.ratingValue) && !visibleHas(textNorm, ar.ratingValue)) {
      add('fix', 'rating-not-visible', `${path}.aggregateRating`, `The rating ${clip(str(ar.ratingValue), 20)} does not appear in the page text. Google: "Don't mark up content that is not visible to readers of the page." Show the rating and its count on the page, or remove the markup.`, SRC.policies);
    }
  }
  list(n.review).forEach((rv, i) => {
    if (!isObj(rv)) return;
    if (!has(rv.author)) add('fix', 'review-no-author', `${path}.review[${i}]`, 'A review has no author. Google\'s review snippet docs require it.', SRC.review);
    if (!isObj(rv.reviewRating) || !has(rv.reviewRating.ratingValue)) add('fix', 'review-no-rating', `${path}.review[${i}]`, 'A review has no reviewRating.ratingValue. Google\'s review snippet docs require it.', SRC.review);
  });
}

const priceFormat = (p) => `The price ${shown(p, 30)} is not a plain number. schema.org's guidelines for price: digits with "." for the decimal point, no thousands separator and no currency symbol; the currency goes in priceCurrency.`;
function priceOf(offer) {
  if (!isObj(offer)) return null;
  if (has(offer.price)) return offer.price;
  if (isObj(offer.priceSpecification) && has(offer.priceSpecification.price)) return offer.priceSpecification.price;
  return null;
}

const CHECKS = {
  software(n, path, add, textNorm) {
    if (!texts(n.name).length) add('fix', 'no-name', path, 'No "name". Google lists name as required for software app markup.', SRC.software);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    const offers = list(n.offers);
    const prices = offers.map(priceOf).filter((p) => p !== null);
    if (!offers.length) add('eligibility', 'no-offers', path, 'No "offers". Google requires offers.price for software app rich results; set price to 0 for a free app.', SRC.software);
    else if (!prices.length) {
      const low = offers.some((o) => isObj(o) && has(o.lowPrice));
      add('eligibility', 'no-price', `${path}.offers`, low ? 'offers has lowPrice but no price. Google\'s software app docs ask for offers.price.' : 'offers has no price. Google requires offers.price (0 for a free app).', SRC.software);
    } else prices.forEach((p) => {
      if (!isPlainNumber(p)) add('fix', 'price-format', `${path}.offers`, priceFormat(p), SRC.sPrice);
      else if (textNorm !== null && !priceVisible(textNorm, p)) add('fix', 'price-not-visible', `${path}.offers`, `The price ${clip(str(p), 30)} does not appear in the page text. Mark up the price the page shows.`, SRC.policies);
    });
    if (!has(n.aggregateRating) && !has(n.review)) {
      add('eligibility', 'no-rating', path, 'Neither aggregateRating nor review. Google requires one of them for software app rich results. Add one only if real ratings are shown on this page; otherwise accept no software rich result rather than invent one.', SRC.software);
    }
    checkRating(n, path, add, textNorm);
    if (!has(n.applicationCategory)) add('improve', 'no-category', path, 'No applicationCategory (Google recommends it, as a supported app type such as BusinessApplication).', SRC.software);
    if (!has(n.operatingSystem)) add('improve', 'no-os', path, 'No operatingSystem (Google recommends it: the operating system(s) required to use the app).', SRC.software);
  },

  product(n, path, add, textNorm) {
    if (!texts(n.name).length) add('fix', 'no-name', path, 'No "name". Google lists name as required for product snippets.', SRC.product);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    if (!has(n.review) && !has(n.aggregateRating) && !has(n.offers)) add('eligibility', 'no-review-rating-offer', path, 'Product snippets require one of review, aggregateRating or offers.', SRC.product);
    list(n.offers).forEach((o, i) => {
      if (!isObj(o)) return;
      const p = priceOf(o);
      if (p === null && !has(o.lowPrice)) add('eligibility', 'offer-no-price', `${path}.offers[${i}]`, 'An Offer has no price (or priceSpecification.price), which Google requires.', SRC.product);
      if (p !== null && !has(o.priceCurrency)) add('improve', 'offer-no-currency', `${path}.offers[${i}]`, 'An Offer has no priceCurrency, which Google recommends for product snippets.', SRC.product);
      if (p !== null && !isPlainNumber(p)) add('fix', 'price-format', `${path}.offers[${i}]`, priceFormat(p), SRC.sPrice);
      else if (p !== null && textNorm !== null && !priceVisible(textNorm, p)) add('fix', 'price-not-visible', `${path}.offers[${i}]`, `The price ${clip(str(p), 30)} does not appear in the page text.`, SRC.policies);
    });
    checkRating(n, path, add, textNorm);
  },

  organization(n, path, add, textNorm) {
    // Google: "There are no required properties"; everything below is recommended.
    [['name', 'name'], ['url', 'url'], ['logo', 'logo'], ['sameAs', 'sameAs (your official profiles)'], ['description', 'description']].forEach(([k, label]) => {
      if (!has(n[k])) add('improve', 'org-no-' + k.toLowerCase(), path, `No ${label}. Google has no required Organization properties but recommends adding the relevant ones.`, SRC.organization);
    });
    const orgUrl = urlOf(list(n.url)[0]);
    if (has(n.url) && !/^https?:\/\//.test(orgUrl)) add('fix', 'org-url-relative', path, `url ${shown(orgUrl || list(n.url)[0], 80)} is not an absolute URL.`, SRC.sOrganization);
    const logo = urlOf(list(n.logo)[0]);
    if (has(n.logo) && !/^https?:\/\//.test(logo)) add('fix', 'org-logo-url', path, 'logo is not an absolute image URL (or ImageObject with a url).', SRC.sOrganization);
    if (has(n.name) && textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    if (has(n.aggregateRating) || has(n.review)) {
      add('info', 'org-self-serving', path, 'Organization markup carries ratings or reviews. Google: if the entity controls the reviews about itself, pages using Organization markup are ineligible for the star review feature.', SRC.review);
      checkRating(n, path, add, textNorm);
    }
  },

  video(n, path, add, textNorm) {
    // Google's required VideoObject properties: name, thumbnailUrl, uploadDate.
    if (!texts(n.name).length) add('eligibility', 'video-no-name', path, 'No "name". Google requires the video\'s title for video results.', SRC.video);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('improve', 'video-name-not-visible', path, `The video title ${quote(n.name)} is not in the page text. Show the title next to the video.`, SRC.policies);
    if (!has(n.thumbnailUrl)) add('eligibility', 'video-no-thumbnail', path, 'No "thumbnailUrl". Google requires a URL of the video\'s own thumbnail image.', SRC.video);
    if (!has(n.uploadDate)) add('eligibility', 'video-no-upload-date', path, 'No "uploadDate". Google requires the date the video was first published, in ISO 8601.', SRC.video);
    else if (!parseIsoDate(n.uploadDate)) add('fix', 'video-bad-date', path, `uploadDate ${quote(n.uploadDate)} is not an ISO 8601 date.`, SRC.video);
    else if (/T/.test(str(n.uploadDate)) && !/(Z|[+-]\d{2}:?\d{2})$/.test(str(n.uploadDate))) add('improve', 'video-date-no-zone', path, 'uploadDate has a time but no time zone. Google recommends including time zone information.', SRC.video);
    const missing = ['description', 'duration'].filter((k) => !has(n[k]));
    if (!has(n.contentUrl) && !has(n.embedUrl)) missing.push('contentUrl or embedUrl');
    if (missing.length) add('improve', 'video-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.video);
  },

  event(n, path, add, textNorm, today) {
    // Google's required Event properties: name, startDate, location, location.address.
    if (!texts(n.name).length) add('eligibility', 'event-no-name', path, 'No "name". Google requires the event\'s full title.', SRC.event);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The event name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    const start = has(n.startDate) ? parseIsoDate(n.startDate) : null;
    if (!has(n.startDate)) add('eligibility', 'event-no-start', path, 'No "startDate". Google requires the start date and time, in ISO 8601.', SRC.event);
    else if (!start) add('fix', 'event-bad-date', path, `startDate ${quote(n.startDate)} is not an ISO 8601 date.`, SRC.event);
    const end = has(n.endDate) ? parseIsoDate(n.endDate) : null;
    if (has(n.endDate) && !end) add('fix', 'event-bad-end', path, `endDate ${quote(n.endDate)} is not an ISO 8601 date.`, SRC.event);
    const from = moment(n.startDate), to = moment(n.endDate);
    if (start && end && (from && to && from.zoned === to.zoned ? to.t < from.t : end < start)) add('fix', 'event-end-before-start', path, 'endDate is before startDate.', SRC.sEvent);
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
    if (!texts(n.name).length) add('eligibility', 'local-no-name', path, 'No "name". Google requires the business name.', SRC.localBusiness);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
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
    if (isRef(me)) { add('eligibility', 'profile-entity-ref', `${path}.mainEntity`, `mainEntity points to "@id" ${quote(me['@id'], 100)}, which this page does not define, so the Person or Organization that Google requires can't be read here.`, SRC.profilePage); return; }
    const t = typesOf(me);
    if (!t.includes('Person') && !t.some((x) => /Organization$/.test(x))) add('eligibility', 'profile-entity-type', `${path}.mainEntity`, `mainEntity is typed ${clip(t.join('/'), 60) || 'nothing'}. Google expects a Person or an Organization.`, SRC.profilePage);
    if (!texts(me.name).length && !texts(me.alternateName).length) add('eligibility', 'profile-no-name', `${path}.mainEntity`, 'mainEntity has no "name" (or alternateName), which Google requires.', SRC.profilePage);
    else if (texts(me.name).length && textNorm !== null && !visibleHas(textNorm, me.name)) add('fix', 'name-not-visible', `${path}.mainEntity`, `The name ${quote(me.name)} does not appear in the page text.`, SRC.policies);
    const missing = ['description', 'image', 'sameAs'].filter((k) => !has(me[k]));
    if (missing.length) add('improve', 'profile-recommended', `${path}.mainEntity`, `Google recommends ${missing.join(', ')} on the person or organization.`, SRC.profilePage);
  },

  jobposting(n, path, add, textNorm, today) {
    // Google's required JobPosting properties: datePosted, description, hiringOrganization, jobLocation (or, for a fully
    // remote job, applicantLocationRequirements with jobLocationType TELECOMMUTE), title.
    if (!texts(n.title).length) add('eligibility', 'job-no-title', path, 'No "title". Google requires the job title (the title only, with no codes, dates, salary or company name).', SRC.jobPosting);
    else if (textNorm !== null && !visibleHas(textNorm, n.title)) add('fix', 'name-not-visible', path, `The job title ${quote(n.title)} does not appear in the page text.`, SRC.policies);
    if (!has(n.description)) add('eligibility', 'job-no-description', path, 'No "description". Google requires the full job description, in HTML.', SRC.jobPosting);
    else if (has(n.title) && norm(str(n.description)) === norm(str(n.title))) add('eligibility', 'job-description-is-title', path, 'The description is the same as the title. Google: the description can\'t be the same as the title.', SRC.jobPosting);
    const posted = has(n.datePosted) ? parseIsoDate(n.datePosted) : undefined;
    if (posted === undefined) add('eligibility', 'job-no-date', path, 'No "datePosted". Google requires the date the employer first posted the job, in ISO 8601.', SRC.jobPosting);
    else if (posted === null) add('fix', 'date-format', path, `datePosted ${quote(n.datePosted)} is not an ISO 8601 date.`, SRC.jobPosting);
    else checkFuture(add, path, 'datePosted', n.datePosted, posted, today);
    const org = list(n.hiringOrganization)[0];
    if (!has(org)) add('eligibility', 'job-no-org', path, 'No "hiringOrganization". Google requires the company offering the job (use "confidential" as its name to hire anonymously).', SRC.jobPosting);
    else if (isObj(org) && !has(org.name)) add('eligibility', 'job-org-no-name', `${path}.hiringOrganization`, 'hiringOrganization has no name.' + refNote(org), SRC.jobPosting);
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
    list(n.employmentType).forEach((t) => { if (!EMPLOYMENT.includes(str(t))) add('fix', 'job-employment-type', path, `employmentType ${quote(t)} is not one of Google's values (${EMPLOYMENT.join(', ')}, case-sensitive).`, SRC.jobPosting); });
    if (has(n.baseSalary)) {
      const v = isObj(n.baseSalary) && isObj(n.baseSalary.value) ? n.baseSalary.value : null;
      if (!v) add('fix', 'job-salary-shape', `${path}.baseSalary`, 'baseSalary needs a value (a QuantitativeValue with value, or minValue and maxValue, and unitText).', SRC.jobPosting);
      else {
        if (!SALARY_UNITS.includes(str(v.unitText))) add('fix', 'job-salary-unit', `${path}.baseSalary`, `baseSalary unitText ${quote(v.unitText)} must be one of ${SALARY_UNITS.join(', ')} (case-sensitive).`, SRC.jobPosting);
        if (!has(v.value) && !(has(v.minValue) && has(v.maxValue))) add('fix', 'job-salary-amount', `${path}.baseSalary`, 'baseSalary has neither value nor both minValue and maxValue.', SRC.jobPosting);
        if (!has(n.baseSalary.currency)) add('fix', 'job-salary-currency', `${path}.baseSalary`, 'baseSalary has no currency.', SRC.jobPosting);
        if (textNorm !== null) [v.value, v.minValue, v.maxValue].filter(has).forEach((x) => { if (!priceVisible(textNorm, x)) add('fix', 'job-salary-not-visible', `${path}.baseSalary`, `The salary figure ${clip(str(x), 30)} does not appear in the page text. Google: if you add salary to the structured data, add it to the job posting too.`, SRC.policies); });
      }
    }
    if (has(n.validThrough)) {
      const vt = parseIsoDate(n.validThrough);
      if (vt === null) add('fix', 'date-format', path, `validThrough ${quote(n.validThrough)} is not an ISO 8601 date.`, SRC.jobPosting);
      else if (today - vt > DAY) add('fix', 'job-expired', path, `validThrough (${clip(str(n.validThrough), 40)}) has passed. Google asks you to take expired postings down or remove their JobPosting markup.`, SRC.jobPosting);
    }
    const missing = ['baseSalary', 'employmentType', 'identifier', 'directApply'].filter((k) => !isSet(n[k]));
    if (missing.length) add('improve', 'job-recommended', path, `Google recommends ${missing.join(', ')}${has(n.validThrough) ? '' : ', and validThrough if the posting expires'}.`, SRC.jobPosting);
  },

  dataset(n, path, add, textNorm) {
    // Google's required Dataset properties: name, description (50 to 5,000 characters).
    if (!texts(n.name).length) add('eligibility', 'dataset-no-name', path, 'No "name". Google requires a descriptive name for the dataset.', SRC.dataset);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    const d = str(n.description);
    if (!d) add('eligibility', 'dataset-no-description', path, 'No "description". Google requires a summary of 50 to 5,000 characters.', SRC.dataset);
    else if (d.length < 50 || d.length > 5000) add('eligibility', 'dataset-description-length', path, `The description is ${d.length} characters. Google requires 50 to 5,000.`, SRC.dataset);
    list(n.distribution).forEach((dd, i) => {
      if (!isObj(dd) || !has(dd.contentUrl)) add('eligibility', 'dataset-download-no-url', `${path}.distribution${list(n.distribution).length > 1 ? `[${i}]` : ''}`, 'A distribution (DataDownload) has no contentUrl, the link to the download.', SRC.dataset);
      else if (!has(dd.encodingFormat)) add('improve', 'dataset-download-format', `${path}.distribution`, 'A distribution has no encodingFormat (the file format, such as text/csv). Google recommends it.', SRC.dataset);
    });
    const missing = ['creator', 'license', 'distribution', 'url', 'keywords', 'isAccessibleForFree'].filter((k) => !isSet(n[k]));
    if (missing.length) add('improve', 'dataset-recommended', path, `Google recommends ${missing.join(', ')}.`, SRC.dataset);
  },

  course(n, path, add, textNorm) {
    // Google's course list: name and description required; its guidelines add "Each course must have valid name and provider properties."
    if (!texts(n.name).length) add('eligibility', 'course-no-name', path, 'No "name". Google requires the course title.', SRC.course);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The course ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    const d = str(n.description);
    if (!d) add('eligibility', 'course-no-description', path, 'No "description". Google requires a course description.', SRC.course);
    else if (d.length > 60) add('info', 'course-description-long', path, `The description is ${d.length} characters; Google displays up to 60.`, SRC.course);
    const pv = list(n.provider)[0];
    if (!has(pv) || (isObj(pv) && !has(pv.name))) add('eligibility', 'course-no-provider', path, 'No provider with a name. Google: "Each course must have valid name and provider properties."' + refNote(pv), SRC.course);
  },

  recipe(n, path, add, textNorm, today) {
    // Google's required Recipe properties: image, name.
    if (!texts(n.name).length) add('eligibility', 'recipe-no-name', path, 'No "name". Google requires the name of the dish.', SRC.recipe);
    else if (textNorm !== null && !visibleHas(textNorm, n.name)) add('fix', 'name-not-visible', path, `The name ${quote(n.name)} does not appear in the page text.`, SRC.policies);
    if (!has(n.image)) add('eligibility', 'recipe-no-image', path, 'No "image". Google requires an image of the finished dish.', SRC.recipe);
    ['prepTime', 'cookTime', 'totalTime'].forEach((k) => { if (has(n[k]) && !isIsoDuration(n[k])) add('fix', 'recipe-duration', path, `${k} ${quote(n[k])} is not an ISO 8601 duration such as PT20M.`, SRC.recipe); });
    if (has(n.datePublished)) {
      const d = parseIsoDate(n.datePublished);
      if (d === null) add('fix', 'date-format', path, `datePublished ${quote(n.datePublished)} is not an ISO 8601 date.`, SRC.recipe);
      else checkFuture(add, path, 'datePublished', n.datePublished, d, today);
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
      if (!texts(q.name).length) add('fix', 'faq-no-question-text', qp, 'A Question has no name (the question text).', SRC.sAccepted);
      const a = list(q.acceptedAnswer)[0];
      const aText = isObj(a) ? str(a.text) : '';
      if (!aText) add('fix', 'faq-no-answer', qp, 'A Question has no acceptedAnswer with text.', SRC.sAccepted);
      if (textNorm !== null) {
        if (has(q.name) && !visibleHas(textNorm, q.name)) add('fix', 'faq-q-not-visible', qp, `The question ${quote(q.name)} is not in the page text. Mark up only the FAQ readers can see.`, SRC.policies);
        if (aText && !visibleHas(textNorm, aText, 120)) add('fix', 'faq-a-not-visible', qp, 'An answer does not match the page text. The marked-up answer must be the one readers see.', SRC.policies);
      }
    });
  },

  howto(n, path, add, textNorm) {
    add('info', 'howto-retired', path, 'Google removed its How-to documentation on 14 September 2023, as the rich result "is no longer shown in search results, on both desktop and mobile devices". The markup is still valid schema.org.', SRC.changelog);
    if (!texts(n.name).length) add('improve', 'howto-no-name', path, 'No name: say what the instructions achieve.', SRC.sHowTo);
    const steps = list(n.step);
    if (!steps.length) { add('fix', 'howto-no-steps', path, 'HowTo has no step, so it describes no instructions.', SRC.sHowTo); return; }
    steps.forEach((s, i) => {
      const sp = `${path}.step[${i}]`;
      if (typeof s === 'string') { if (textNorm !== null && !visibleHas(textNorm, s, 120)) add('fix', 'howto-step-not-visible', sp, 'A step is not in the page text.', SRC.policies); return; }
      if (!isObj(s)) return;
      const t = typesOf(s);
      if (!t.some((x) => ['HowToStep', 'HowToSection', 'CreativeWork'].includes(x))) add('fix', 'howto-step-type', sp, `A step is typed ${clip(t.join('/'), 60) || 'nothing'}; schema.org expects HowToStep, HowToSection, CreativeWork or Text.`, SRC.sHowTo);
      const words = str(s.text) || str(s.name);
      if (!words && !has(s.itemListElement)) add('improve', 'howto-step-empty', sp, 'A step has no text, name or itemListElement, so it says nothing.', SRC.sHowToStep);
      if (words && textNorm !== null && !visibleHas(textNorm, words, 120)) add('fix', 'howto-step-not-visible', sp, `The step "${clip(words, 60)}" is not in the page text.`, SRC.policies);
    });
  },

  article(n, path, add, textNorm, today) {
    // Google: "There are no required properties"; recommended: author, dateModified, datePublished, headline, image.
    if (!texts(n.headline).length) add('improve', 'article-no-headline', path, 'No headline (Google recommends it; keep it concise).', SRC.article);
    else if (textNorm !== null && !visibleHas(textNorm, n.headline)) add('fix', 'headline-not-visible', path, `The headline ${quote(n.headline)} is not in the page text.`, SRC.policies);
    if (!has(n.image)) add('improve', 'article-no-image', path, 'No image (Google recommends it).', SRC.article);
    const authors = list(n.author);
    if (!authors.length) add('improve', 'article-no-author', path, 'No author (Google recommends author, author.name and author.url).', SRC.article);
    authors.forEach((a, i) => {
      const ap = `${path}.author${authors.length > 1 ? `[${i}]` : ''}`;
      if (isRef(a)) { add('improve', 'author-ref', ap, `author points to "@id" ${quote(a['@id'], 100)}, which this page does not define, so the author's type, name and url can't be read here.`, SRC.article); return; }
      if (!isObj(a)) { add('improve', 'author-not-typed', ap, 'author is plain text. Google: use the Person type for people and Organization for organizations.', SRC.article); return; }
      const t = typesOf(a);
      if (!t.includes('Person') && !t.includes('Organization')) add('improve', 'author-type', ap, `author is typed ${clip(t.join('/'), 60) || 'nothing'}. Google: use Person for people, Organization for organizations (not Thing).`, SRC.article);
      if (!has(a.name)) add('improve', 'author-no-name', ap, 'author has no name.', SRC.article);
      if (!has(a.url)) add('improve', 'author-no-url', ap, 'author has no url (a page about the author; Google recommends it).', SRC.article);
    });
    const pub = has(n.datePublished) ? parseIsoDate(n.datePublished) : undefined;
    const mod = has(n.dateModified) ? parseIsoDate(n.dateModified) : undefined;
    if (pub === undefined) add('improve', 'article-no-published', path, 'No datePublished (Google recommends it).', SRC.article);
    if (mod === undefined) add('improve', 'article-no-modified', path, 'No dateModified (Google recommends it).', SRC.article);
    if (pub === null) add('fix', 'date-format', path, `datePublished ${quote(n.datePublished)} is not an ISO 8601 date.`, SRC.sArticle);
    if (mod === null) add('fix', 'date-format', path, `dateModified ${quote(n.dateModified)} is not an ISO 8601 date.`, SRC.sArticle);
    if (pub && mod && mod < pub) add('fix', 'modified-before-published', path, 'dateModified is earlier than datePublished.', SRC.sArticle);
    [['datePublished', pub], ['dateModified', mod]].forEach(([k, d]) => { if (d) checkFuture(add, path, k, n[k], d, today); });
  },

  breadcrumb(n, path, add, textNorm) {
    const items = list(n.itemListElement);
    if (items.length < 2) add('eligibility', 'crumb-too-short', path, `BreadcrumbList has ${items.length} ListItem${items.length === 1 ? '' : 's'}; Google asks for at least two.`, SRC.breadcrumb);
    const positions = [];
    items.forEach((it, i) => {
      const ip = `${path}.itemListElement[${i}]`;
      if (!isObj(it)) { add('fix', 'crumb-not-item', ip, 'An entry is not a ListItem.', SRC.breadcrumb); return; }
      const nameV = has(it.name) ? it.name : isObj(it.item) ? it.item.name : undefined;
      if (!texts(nameV).length) add('fix', 'crumb-no-name', ip, 'A ListItem has no name (Google requires it).', SRC.breadcrumb);
      else if (textNorm !== null && !visibleHas(textNorm, nameV)) add('fix', 'crumb-not-visible', ip, `The breadcrumb ${quote(nameV)} is not in the page text.`, SRC.policies);
      const pos = posOf(it.position);
      if (pos === null) add('fix', 'crumb-no-position', ip, 'A ListItem has no whole-number position (Google requires it; position 1 is the start of the trail).', SRC.breadcrumb);
      else positions.push(pos);
      const last = i === items.length - 1;
      const url = urlOf(it.item);
      if (!last && !url) add('fix', 'crumb-no-item', ip, 'A ListItem other than the last has no item URL (Google requires it except for the last crumb).', SRC.breadcrumb);
      if (url && !/^https?:\/\//.test(url)) add('improve', 'crumb-relative', ip, `item ${shown(url, 80)} is not an absolute URL.`, SRC.breadcrumb);
    });
    if (positions.length) {
      const sorted = [...positions].sort((a, b) => a - b);
      const seq = sorted.every((p, i) => p === i + 1);
      if (!seq) add('improve', 'crumb-sequence', path, `Positions are ${positions.slice(0, 8).join(', ')}${positions.length > 8 ? ' …' : ''}; number them 1, 2, 3 ... from the start of the trail.`, SRC.breadcrumb);
    }
  },
};

function check(cfg, internal) {
  if (!isObj(cfg)) die('Config must be a JSON object.');
  if (cfg.generate !== undefined) return generate(cfg);
  const unknownKeys = Object.keys(cfg).filter((k) => !['pageType', 'jsonld', 'html', 'visibleText', 'today'].includes(k));
  if (unknownKeys.length) die(`Unrecognised field${unknownKeys.length > 1 ? 's' : ''}: ${unknownKeys.slice(0, 5).map((k) => quote(k, 40)).join(', ')}${unknownKeys.length > 5 ? ' and more' : ''}.`, 'Expected: pageType, jsonld, html, visibleText, today.');
  const PAGE_TYPES = 'Use one of: software, product, organization, faq, howto, article, breadcrumb, video, event, localbusiness, profile, jobposting, dataset, course, recipe.';
  let kind = null;
  if (cfg.pageType !== undefined && cfg.pageType !== null && cfg.pageType !== '') {
    if (typeof cfg.pageType !== 'string') die('"pageType" must be text.', PAGE_TYPES);
    kind = own(ALIASES, cfg.pageType.toLowerCase().replace(/\s+/g, ''));
    if (!kind) die(`Unknown pageType ${quote(cfg.pageType, 40)}.`, PAGE_TYPES);
  }
  ['html', 'visibleText'].forEach((k) => { if (cfg[k] !== undefined && cfg[k] !== null && typeof cfg[k] !== 'string') die(`"${k}" must be text.`); });
  const j = cfg.jsonld;
  if (j !== undefined && j !== null && typeof j !== 'string' && typeof j !== 'object') die('"jsonld" must be an object, a list or text.');
  let today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  if (cfg.today !== undefined) {
    today = typeof cfg.today === 'string' ? parseIsoDate(cfg.today) : null;
    if (!today) die('"today" must be a date as YYYY-MM-DD.');
  }

  // ---- gather JSON-LD blocks and the page text
  const blocks = [];
  let pageHtml = typeof cfg.html === 'string' && cfg.html.trim() ? cfg.html : '';
  if (pageHtml && !(internal && internal.ownBlocksOnly)) extractLd(pageHtml).forEach((b) => blocks.push(b));
  if (typeof j === 'string' && j.trim()) {
    if (/<script[\s/>]/i.test(j)) {
      extractLd(j).forEach((b) => blocks.push(b));
      if (!pageHtml && /<(body|p|h1|h2|div|main)\b/i.test(j)) pageHtml = j;
    } else blocks.push(j);
  } else if (j && typeof j === 'object') blocks.push(j);
  if (!blocks.length) die('No JSON-LD found.', 'Set "jsonld" (an object, a JSON string, or HTML with <script type="application/ld+json">), or "html".');
  const textNorm = haystack(pageHtml, typeof cfg.visibleText === 'string' && cfg.visibleText.trim() ? cfg.visibleText : '');

  const findings = [];
  const add = (level, id, path, textMsg, source) => findings.push({ level, id, path, text: textMsg, source });
  const collected = collectNodes(blocks, findings), nodes = collected.nodes;
  // A carousel (ItemList) holds its entities inside ListItems; check those entities too.
  const lists = nodes.filter((x) => typesOf(x.node).includes('ItemList'));
  lists.forEach((x) => list(x.node.itemListElement).forEach((it, i) => {
    if (isObj(it) && isObj(it.item) && typesOf(it.item).length && !collected.have.has(it.item)) { collected.have.add(it.item); nodes.push({ node: it.item, path: `${x.path}.itemListElement[${i}].item` }); }
  }));

  // ---- which nodes to check
  const found = nodes.map((x) => ({ path: x.path, types: typesOf(x.node).map((t) => clip(t, 60)) }));
  // Every node of a known type is checked; the page type decides which one must exist.
  const targets = [];
  nodes.forEach((x) => {
    const k = kind && isType(x.node, kind) ? kind : KIND_ORDER.find((kk) => isType(x.node, kk));
    if (k) targets.push({ node: x.node, path: x.path, kind: k });
  });
  if (kind && nodes.length && !targets.some((t) => t.kind === kind)) {
    const names = Array.from(new Set(found.flatMap((f) => f.types)));
    add('fix', 'type-missing', '-', `The page is ${KINDS[kind].page} but no ${KINDS[kind].label} node was found (found: ${names.slice(0, 8).join(', ') || 'none'}${names.length > 8 ? ' and ' + (names.length - 8) + ' more' : ''}).`, SRC.policies);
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
        if (!isObj(it) || posOf(it.position) === null) add('eligibility', 'list-no-position', ip, 'A ListItem has no whole-number position, which Google requires.', SRC.carousel);
        const u = isObj(it) ? str(it.url) || (isObj(it.item) ? str(it.item.url) : '') : '';
        if (!u) add('eligibility', 'list-no-url', ip, 'A ListItem has no url. Google requires a unique URL for each item.', SRC.carousel);
        else if (urls.includes(u)) add('eligibility', 'list-duplicate-url', ip, `The URL ${clip(u, 100)} is used twice. Google: each item must have a unique URL.`, SRC.carousel);
        else urls.push(u);
      });
    });
  }


  if (textNorm === null) add('info', 'no-visible-text', '-', 'No page text supplied, so nothing was checked against what readers see. Set "html" or "visibleText" to run those checks.', SRC.policies);
  add('info', 'ai-features', '-', 'Google says structured data is not required for its generative AI search features (AI Overviews and AI Mode) and that "there\'s no special schema.org markup you need to add". Its structured data policies still apply: mark up only what readers can see.', SRC.aiGuide);

  const count = (lvl) => findings.filter((f) => f.level === lvl).length;
  const fixes = count('fix');
  const elig = count('eligibility');
  const label = kind ? KINDS[kind].label : 'the page';
  let verdict;
  if (fixes) verdict = { level: 'fix', headline: 'Fix before publishing', body: `${fixes} ${fixes > 1 ? 'issues break the markup or describe' : 'issue breaks the markup or describes'} something the page does not show.` };
  else if (elig) verdict = { level: 'valid', headline: 'Valid, not rich-result eligible', body: `The markup is sound, but ${elig} Google requirement${elig > 1 ? 's are' : ' is'} missing for ${kind ? KINDS[kind].label + ' ' : ''}rich results.` };
  else if (textNorm === null) verdict = { level: 'valid-unchecked', headline: 'Valid markup, not checked against the page', body: `No broken or unsupported markup found for ${label}, but no page text was supplied, so ratings, prices and names were not compared with what readers see. Set "html" or "visibleText" for a publish verdict.` };
  else verdict = { level: 'ready', headline: 'Ready to publish', body: `No broken or unsupported markup found for ${label}, and what it marks up appears in the page text.` };

  const fixList = findings.filter((f) => f.level === 'fix' || f.level === 'eligibility' || f.level === 'improve')
    .map((f) => ({ level: f.level, path: f.path, do: f.text, source: f.source }));

  return { pageType: kind, checked: targets.map((t) => ({ path: t.path, type: typesOf(t.node).map((x) => clip(x, 60)).join('/') })), found, visibleTextChecked: textNorm !== null, findings, fixes: fixList, verdict };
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
  Object.keys(v).forEach((k) => { if (!GEN_SUB[label].includes(k)) die(`Unknown field "generate.${label}.${clip(k, 40)}".`, 'Allowed: ' + GEN_SUB[label].join(', ') + '.'); });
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
  const bad = () => die(`${label} must be a full address starting with http:// or https:// (got "${clip(raw, 60)}").`, hint || 'A full address such as https://example.com/page.');
  if (/[\s"'<>\\`{}|^]/.test(raw)) die(`${label} has a space, a quote or another character an address can't hold (got "${clip(raw, 80)}").`, 'Write a space as %20 and a quote as %27, or copy the address from the browser.');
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
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(raw)) die(`${label} must be a number such as 49, 1,299 or 49.00 (got "${clip(str(v), 60)}").`);
  return raw.replace(/,/g, '');
}
function genCurrency(v, label) {
  const c = str(v).toUpperCase();
  if (c && !/^[A-Z]{3}$/.test(c)) die(`${label} must be a three-letter currency code such as USD or EUR (got "${clip(str(v), 60)}").`, 'Google asks for the ISO 4217 currency code.');
  return c;
}
function genRating(o, path, add, label) {
  const v = str(o.ratingValue), c = str(o.ratingCount);
  if (!v && !c) return null;
  if (!v || !c) { add('improve', 'rating-incomplete', path, `Only half a rating was entered, so it was left out. Google's review snippet docs ask for a value and a count; give both, or neither.`, SRC.review); return null; }
  if (!/^\d+(\.\d+)?$/.test(v) || +v < 1 || +v > 5) die(`${label}.ratingValue must be a number from 1 to 5 (got "${clip(v, 60)}").`, 'Google assumes a 1 to 5 scale when no bestRating is given; this generator uses that scale.');
  if (!/^\d+$/.test(c) || +c < 1) die(`${label}.ratingCount must be a whole number of 1 or more (got "${clip(c, 60)}").`);
  add('info', 'rating-visible', path, `A rating of ${clip(v, 12)} from ${clip(c, 12)} ratings was included because you entered it. Google: "Don't mark up content that is not visible to readers of the page." Show the same rating and count on the page.`, SRC.policies);
  return { '@type': 'AggregateRating', ratingValue: v, ratingCount: c };
}
// One review of the thing on the page, only with both an author and a rating (Google's review snippet requires both).
function genReview(o, path, add, label) {
  const a = oneLine(str(o.reviewAuthor)), v = str(o.reviewRating), b = oneLine(str(o.reviewBody));
  if (!a && !v && !b) return null;
  if (!a || !v) { add('improve', 'review-incomplete', path, 'A review needs both an author and a rating, so it was left out. Google\'s review snippet docs require author and reviewRating.ratingValue.', SRC.review); return null; }
  if (!/^\d+(\.\d+)?$/.test(v) || +v < 1 || +v > 5) die(`${label}.reviewRating must be a number from 1 to 5 (got "${clip(v, 60)}").`);
  const r = { '@type': 'Review', author: { '@type': 'Person', name: a }, reviewRating: { '@type': 'Rating', ratingValue: v, bestRating: '5' } };
  if (b) r.reviewBody = b;
  add('info', 'review-visible', path, `A review by ${clip(a, 60)} was included because you entered it. Show the same review on the page; Google's review snippet guidelines ask for reviews readers can see.`, SRC.review);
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
// A list, or text with one entry per line.
function genLines(v, label, max) {
  if (v === undefined || v === null || v === '') return [];
  if (typeof v !== 'string' && !Array.isArray(v)) die(`"${label}" must be a list, or text with one entry per line.`);
  return genList(Array.isArray(v) ? v : v.split(/\n/), label, max);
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
  if (!m || !parseIsoDate(m[1])) die(`"${label}" must be an ISO 8601 date such as 2026-10-29 or 2026-10-29T09:00:00+01:00 (got "${clip(s, 60)}").`);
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
  if (!/^P(?=\d|T\d)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/.test(s)) die(`"${label}" must be an ISO 8601 duration such as PT1M54S (1 minute 54 seconds) or PT1H (got "${clip(str(v), 60)}").`);
  return s;
}
function genSameAs(v, label) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 20) die(`"${label}" must be a list of up to 20 profile URLs.`);
  return v.map((u, i) => { if (typeof u !== 'string') die(`${label}[${i}] must be a profile URL.`); return genUrl(u, `${label}[${i}]`, false); }).filter(Boolean);
}

function generate(cfg) {
  const extra = Object.keys(cfg).filter((k) => !['generate', 'today'].includes(k));
  if (extra.length) die(`With "generate", the only other field is "today" (got ${extra.slice(0, 5).map((k) => quote(k, 40)).join(', ')}).`);
  if (cfg.today !== undefined && !parseIsoDate(cfg.today)) die('"today" must be a date as YYYY-MM-DD.');
  const g = cfg.generate;
  if (!isObj(g)) die('"generate" must be an object.');
  Object.keys(g).forEach((k) => { if (!GEN_FIELDS.includes(k)) die(`Unknown field "generate.${clip(k, 40)}".`, 'Allowed: ' + GEN_FIELDS.join(', ') + '.'); });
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
  if (/[?&](utm_[a-z]+|gclid|fbclid|msclkid)=/i.test(url)) add('improve', 'tracking-in-canonical', 'meta', `The page URL carries tracking parameters (${clip(url.replace(/^[^?]*/, ''), 100)}). Use the clean address as the canonical, so every tagged link points to one page.`, GSRC.canonical);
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
    if (!str(g.siteName)) add('info', 'default-site-name', 'WebSite', `WebSite name was set to the organization name, "${clip(org.name, 80)}". Enter a site name if your site goes by another one.`, GSRC.siteNames);
    nodes.push(site);
    if (url.replace(/[?#].*$/, '').replace(/\/$/, '') !== origin) add('fix', 'website-not-home', 'WebSite', `WebSite markup belongs on the home page. Google: "The WebSite structured data must be on the home page of the site." Your URL is ${clip(url, 120)}; use it on ${clip(origin, 80)}/.`, GSRC.siteNames);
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
      const t = own({ person: 'Person', organization: 'Organization' }, tRaw);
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
    if (!LOCAL_TYPES.includes(t)) die(`"localBusiness.businessType" must be LocalBusiness or one of its schema.org subtypes, such as Restaurant, Dentist or Store (got "${clip(t, 40)}").`, 'Names are case-sensitive. Leave it out for LocalBusiness.');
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
    const et = own({ person: 'Person', organization: 'Organization' }, str(pr.entityType).toLowerCase() || 'person');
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
    types.forEach((t) => { if (!EMPLOYMENT.includes(t)) die(`"jobPosting.employmentType" must be from ${EMPLOYMENT.join(', ')} (got "${clip(t, 60)}").`); });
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
      const ct = own({ person: 'Person', organization: 'Organization' }, str(d.creatorType).toLowerCase() || 'organization');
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
        setIf(o, 'encodingFormat', oneLine(genText(x.encodingFormat, `dataset.downloads[${i}].encodingFormat`)));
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
      genText(x.name, `courseList.courses[${i}].name`); genText(x.description, `courseList.courses[${i}].description`);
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
    const ing = genLines(r.ingredients, 'recipe.ingredients', 100);
    if (ing.length) n.recipeIngredient = ing;
    const steps = genLines(r.instructions, 'recipe.instructions', 100);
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
      add('info', 'llms-default-name', 'llms.txt', `The llms.txt H1 was set to "${clip(name, 80)}". It describes the whole site, so enter another name if that isn't right.`, GSRC.llms);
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
          const linkText = mdText(ln.title).replace(/[\[\]]/g, '').trim();
          if (!linkText) die(`${p}.title is only brackets, which a markdown link can't show.`);
          L.push(`- [${linkText}](${u})` + (has(ln.note) ? ': ' + mdText(ln.note) : ''));
        });
      });
    }
    llmsTxt = L.join('\n') + '\n';
    add('info', 'llms-format', 'llms.txt', 'llms.txt is a proposed format, not a standard: an H1 with the site name (the only required section), an optional summary in a blockquote, then H2 sections of links. Save it at /llms.txt.', GSRC.llms);
    add('info', 'llms-google', 'llms.txt', 'Google says you do not need new machine-readable files, AI text files, markup or Markdown to appear in Google Search, and that Search ignores such files; its guide names LLMS.txt files. So llms.txt is optional, and not a lever for Google.', SRC.aiGuide);
  }

  // ---- check what was generated, against the page text when given.
  // The page's own JSON-LD is taken out first, so only the generated markup is checked.
  const pageHtml = typeof g.html === 'string' && g.html.trim() ? g.html : '';
  const pageWords = typeof g.visibleText === 'string' && g.visibleText.trim() ? g.visibleText : '';
  const existing = pageHtml ? extractLd(pageHtml).length : 0;
  if (existing) add('info', 'existing-jsonld', 'page', `The page already has ${existing} JSON-LD block${existing > 1 ? 's' : ''}. They were left out of these checks; replace them with the markup above, or check them on their own.`, SRC.policies);
  const htmlBlocks = nodes.map((n) => '<script type="application/ld+json">\n' + JSON.stringify(n, null, 2).replace(/</g, '\\u003c') + '\n<\/script>');
  let checked = null;
  if (nodes.length) {
    const cc = { jsonld: htmlBlocks.join('\n') };
    if (cfg.today !== undefined) cc.today = cfg.today;
    if (pageHtml) cc.html = pageHtml;
    if (pageWords) cc.visibleText = pageWords;
    if (type !== 'other') cc.pageType = type === 'home' ? 'organization' : type === 'courselist' ? 'course' : type;
    checked = check(cc, { ownBlocksOnly: true });
    // Name each finding by the node it is about ("block 2" -> "BreadcrumbList").
    checked.findings.forEach((f) => {
      if (f.id === 'ai-features') return;
      const m = /^block (\d+)(.*)$/.exec(f.path);
      findings.push(m && nodes[+m[1] - 1] ? Object.assign({}, f, { path: nodes[+m[1] - 1]['@type'] + m[2] }) : f);
    });
  } else if (type === 'other') add('info', 'no-entity', 'JSON-LD', 'No main entity for an "other" page; only breadcrumbs (if given) are marked up.', SRC.policies);
  const hay = haystack(pageHtml, pageHtml ? '' : pageWords);
  if (title && hay !== null && hay.trim()) {
    const head = title.split(/\s[|\-–—:]\s/)[0];
    if (!visibleHas(hay, head)) add('improve', 'title-not-on-page', 'meta', `The start of the title (${quote(head, 80)}) isn't in the page text. AAJ's view: a title that matches the page's main heading is less likely to be rewritten.`, GSRC.titleLinks);
  }
  add('info', 'ai-features', '-', 'Google says structured data is not required for its generative AI search features (AI Overviews and AI Mode) and that "there\'s no special schema.org markup you need to add". Its structured data policies still apply: mark up only what readers can see.', SRC.aiGuide);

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
  const L = ['', `AAJ structured data, meta tags and llms.txt (${r.pageType} page)`, '-'.repeat(66), `  ${sentenceCase(r.verdict.headline)}: ${r.verdict.body}`];
  L.push('', 'JSON-LD (paste into the page <head>)', r.jsonldHtml || '  (none for this page type)');
  L.push('', 'Meta tags (paste into the page <head>)', r.metaHtml);
  if (r.llmsTxt !== null) L.push('', 'llms.txt (save as /llms.txt)', r.llmsTxt.trimEnd());
  const sec = (lvl, title, mark) => {
    const rows = r.findings.filter((f) => f.level === lvl);
    if (!rows.length) return;
    L.push('', title);
    rows.forEach((f) => L.push(`  ${mark}  [${f.path}] ${f.text}\n       source: ${f.source || "AAJ's view"}`));
  };
  sec('fix', 'Fix', '!');
  sec('eligibility', 'Rich-result eligibility (Google requirements)', '*');
  sec('improve', 'Improve', '-');
  sec('info', 'Context', 'i');
  return L.join('\n');
}

function render(r) {
  if (r.mode === 'generate') return renderGenerate(r);
  const L = [];
  L.push('');
  L.push(`AAJ structured data check${r.pageType ? ' (' + KINDS[r.pageType].page.replace(/^an? /, '') + ')' : ''}`);
  L.push('-'.repeat(66));
  L.push(`  ${sentenceCase(r.verdict.headline)}: ${r.verdict.body}`);
  const some = (rows, sep) => rows.slice(0, 12).join(sep) + (rows.length > 12 ? sep + 'and ' + (rows.length - 12) + ' more' : '');
  L.push(`  Nodes found: ${some(r.found.map((f) => f.types.join('/')), ', ') || 'none'}`);
  L.push(`  Checked: ${some(r.checked.map((c) => c.type + ' at ' + c.path), '; ') || 'nothing'}   Visible text: ${r.visibleTextChecked ? 'compared' : 'not supplied'}`);
  const sec = (lvl, title, mark) => {
    const rows = r.findings.filter((f) => f.level === lvl);
    if (!rows.length) return;
    L.push('');
    L.push(title);
    rows.forEach((f) => L.push(`  ${mark}  [${f.path}] ${f.text}\n       source: ${f.source}`));
  };
  sec('fix', 'Fix', '!');
  sec('eligibility', 'Rich-result eligibility (Google requirements)', '*');
  sec('improve', 'Improve (recommended)', '-');
  sec('info', 'Context', 'i');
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

function stop(msg, hint) {
  console.error('error: ' + msg);
  if (hint) console.error('       ' + hint);
  console.error('\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}
function main() {
  const args = process.argv.slice(2);
  if (args.length > 1) stop('Give one input: --demo, --help, or one JSON config in quotes.', `Got ${args.length} arguments. A shell splits JSON at its spaces unless the whole config sits inside single quotes.`);
  const arg = args[0];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#![^\n]*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg === undefined || arg === '--demo') {
    cfg = DEMO;
    console.log('(no config, so a demo: a fictional SaaS pricing page whose markup shows a price and rating the page does not)');
  } else {
    // An unset shell variable arrives as an empty argument: that must never be answered with the demo.
    if (!arg.trim()) stop('The argument is empty.', 'Give a JSON config in quotes, or --demo.');
    if (!/^\s*[[{]/.test(arg)) stop(`Unrecognised argument: "${clip(arg, 60)}".`, 'Give a JSON config in quotes, --demo or --help. This engine reads no files.');
    try { cfg = JSON.parse(arg); }
    catch (e) { stop('Invalid JSON: ' + (jsonFault(arg) || 'it could not be read') + '.'); }
  }
  try {
    console.log(render(check(cfg)));
  } catch (e) {
    if (!e.isInputError) throw e;
    stop(e.message, e.hint);
  }
}


// A verdict or label in sentence case, as house style has it: "not-viable", "NOT VIABLE" and
// "NOT VIABLE (pilot)" read "Not viable", "Not viable" and "Not viable (pilot)". Ordinary text keeps its acronyms.
function sentenceCase(s) {
  s = String(s);
  if (/[A-Z]/.test(s) && s === s.toUpperCase()) s = s.toLowerCase();
  else s = s.replace(/^[A-Z][A-Z'\u2019 -]*[A-Z](?=$| \(|:)/, (m) => m.toLowerCase());
  if (/^[a-z]+(?:-[a-z]+)+$/.test(s)) s = s.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
if (require.main === module) main();

module.exports = { check, generate, htmlToText, extractLd, decodeEntities, jsonFault, norm, priceVisible, clip, KINDS, LOCAL_TYPES, SRC, GSRC };
