/**
 * launchBrowser.js
 * ─────────────────────────────────────────────────────────────
 * Provides three helpers:
 *   launchBrowser()  – spin up a Puppeteer instance
 *   newPage(browser) – open a page with resource-blocking + timeouts
 *   closeBrowser(browser) – graceful teardown
 * ─────────────────────────────────────────────────────────────
 */

import puppeteer from 'puppeteer';

// Resource types we never need for DOM scraping – block them for speed
const BLOCKED_RESOURCE_TYPES = new Set([
  'image',
  'stylesheet',
  'font',
  'media',
  'websocket',
  'manifest',
]);

// Third-party domains we don't need (analytics, ads, tracking)
const BLOCKED_DOMAINS = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'facebook.com',
  'twitter.com',
  'cdn.jsdelivr.net',  // leave this in if you need JS from CDN; remove if not
];

/**
 * launchBrowser
 * Launches a Puppeteer browser with sensible defaults for
 * Government of India portals (which often require non-headless
 * mode to pass bot checks).
 *
 * @param {object} [opts]
 * @param {boolean} [opts.headless=false]      – set true for CI
 * @param {boolean} [opts.devtools=false]      – open DevTools panel
 * @param {string[]} [opts.args=[]]            – extra Chrome flags
 * @returns {Promise<import('puppeteer').Browser>}
 */
export async function launchBrowser({
  headless = false,
  devtools = false,
  args = [],
} = {}) {
  const browser = await puppeteer.launch({
    headless,
    devtools,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled', // avoid bot detection
      '--start-maximized',
      ...args,
    ],
    defaultViewport: null, // use full window size
  });

  console.log(`[launchBrowser] Browser launched  (headless=${headless})`);
  return browser;
}

/**
 * newPage
 * Opens a new browser tab, sets navigation timeouts, and
 * intercepts requests to block unnecessary resources.
 *
 * @param {import('puppeteer').Browser} browser
 * @param {object} [opts]
 * @param {number}  [opts.navigationTimeout=60000]  – ms for waitForNavigation
 * @param {number}  [opts.defaultTimeout=30000]     – ms for waitForSelector etc.
 * @param {boolean} [opts.blockResources=true]      – enable resource blocking
 * @returns {Promise<import('puppeteer').Page>}
 */
export async function newPage(browser, {
  navigationTimeout = 60_000,
  defaultTimeout    = 30_000,
  blockResources    = true,
} = {}) {
  const page = await browser.newPage();

  // ── Navigation & selector timeouts ────────────────────────────────────────
  page.setDefaultNavigationTimeout(navigationTimeout);
  page.setDefaultTimeout(defaultTimeout);

  // ── Stealth – mask automation signals ────────────────────────────────────
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  // ── Request interception ──────────────────────────────────────────────────
  if (blockResources) {
    await page.setRequestInterception(true);

    page.on('request', (req) => {
      const type   = req.resourceType();
      const url    = req.url();
      const domain = (() => { try { return new URL(url).hostname; } catch { return ''; } })();

      const shouldBlock =
        BLOCKED_RESOURCE_TYPES.has(type) ||
        BLOCKED_DOMAINS.some((d) => domain.includes(d));

      if (shouldBlock) {
        req.abort();
      } else {
        req.continue();
      }
    });
  }

  // ── Console forwarding (debug aid) ────────────────────────────────────────
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      console.warn(`[PAGE ERROR] ${msg.text()}`);
    }
  });

  console.log('[newPage] Tab ready with timeouts and resource filtering');
  return page;
}

/**
 * closeBrowser
 * Gracefully closes all pages and the browser instance.
 *
 * @param {import('puppeteer').Browser} browser
 */
export async function closeBrowser(browser) {
  if (!browser) return;
  try {
    await browser.close();
    console.log('[closeBrowser] Browser closed cleanly');
  } catch (err) {
    console.error('[closeBrowser] Error during close:', err.message);
  }
}

export default { launchBrowser, newPage, closeBrowser };
