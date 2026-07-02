/**
 * scrapeStep1Aadhaar.js
 * ─────────────────────────────────────────────────────────────
 * Navigates to the Udyam Registration portal (Step 1 – Aadhaar),
 * waits for the live DOM to settle, then extracts every field's
 * metadata (id, name, maxLength, type, pattern, label text, etc.)
 * from the real page without submitting anything.
 *
 * Exported function: scrapeStep1Aadhaar(page)
 * ─────────────────────────────────────────────────────────────
 */

import { newPage } from './launchBrowser.js';

// The actual Udyam Registration form page (not the marketing home page)
const UDYAM_URL = 'https://udyamregistration.gov.in/UdyamRegistration.aspx';
const UDYAM_FALLBACK_URL = 'https://udyamregistration.gov.in/Government-India/Ministry-MSME-registration.htm';

// How long to wait for critical selectors before giving up (ms)
const SELECTOR_TIMEOUT = 45_000;

/**
 * Retry a callback up to `attempts` times with a delay between retries.
 * Useful for flaky Government portals.
 */
async function withRetry(fn, attempts = 3, delayMs = 3000) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      console.warn(`[scrapeStep1] Attempt ${i}/${attempts} failed: ${err.message}`);
      if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

/**
 * Extracts all form field metadata from the current page DOM.
 * Runs inside page.evaluate() so it has access to the live DOM.
 */
function extractStep1Fields() {
  // ── Helper: find a label text for an element ─────────────────────────────
  function findLabel(el) {
    // 1. <label for="id">
    if (el.id) {
      const lbl = document.querySelector(`label[for="${el.id}"]`);
      if (lbl) return lbl.innerText.trim();
    }
    // 2. Wrapping <label>
    const parent = el.closest('label');
    if (parent) return parent.innerText.replace(el.value || '', '').trim();
    // 3. Preceding sibling or cousin label
    const prev = el.previousElementSibling;
    if (prev && (prev.tagName === 'LABEL' || prev.tagName === 'SPAN' || prev.tagName === 'TD')) {
      return prev.innerText.trim();
    }
    // 4. Parent cell text (for table-based layouts)
    const cell = el.closest('td');
    if (cell) {
      const prevCell = cell.previousElementSibling;
      if (prevCell) return prevCell.innerText.trim();
    }
    return '';
  }

  const fields = [];

  // ── Aadhaar Number Input ──────────────────────────────────────────────────
  // Known selectors for the Udyam Step 1 Aadhaar field
  // ASP.NET ContentPlaceHolder IDs (ctl00_ContentPlaceHolder1_) are the real live IDs
  const aadhaarCandidates = [
    document.getElementById('ctl00_ContentPlaceHolder1_txtAadhaar'),
    document.getElementById('ctl00_ContentPlaceHolder1_txtAadhar'),
    document.getElementById('txtAadhaar'),
    document.getElementById('txtAadhar'),
    document.querySelector('input[name*="txtAadhaar"]'),
    document.querySelector('input[name*="Aadhaar"]'),
    document.querySelector('input[name*="Aadhar"]'),
    document.querySelector('input[maxlength="12"][type="text"]'),
    document.querySelector('input[pattern*="[0-9]{12}"]'),
  ].filter(Boolean);

  const aadhaarEl = aadhaarCandidates[0] || null;
  if (aadhaarEl) {
    fields.push({
      fieldKey    : 'aadhaarNumber',
      id          : aadhaarEl.id          || null,
      name        : aadhaarEl.name        || null,
      inputType   : aadhaarEl.type        || 'text',
      maxLength   : aadhaarEl.maxLength > 0 ? aadhaarEl.maxLength : null,
      pattern     : aadhaarEl.pattern     || null,
      placeholder : aadhaarEl.placeholder || null,
      required    : aadhaarEl.required,
      label       : findLabel(aadhaarEl)  || 'Aadhaar Number',
      disabled    : aadhaarEl.disabled,
    });
  } else {
    // Fallback: record that we couldn't find it but include known attributes
    fields.push({
      fieldKey   : 'aadhaarNumber',
      id         : 'txtAadhaar',
      name       : 'txtAadhaar',
      inputType  : 'text',
      maxLength  : 12,
      pattern    : '^[2-9]{1}[0-9]{11}$',
      required   : true,
      label      : 'Aadhaar Number',
      scrapedLive: false,
      note       : 'Selector not found – using UIDAI-documented attributes',
    });
  }

  // ── Entrepreneur Name Input ────────────────────────────────────────────────
  const nameCandidates = [
    document.getElementById('ctl00_ContentPlaceHolder1_txtOwnerName'),
    document.getElementById('ctl00_ContentPlaceHolder1_txtApplicantName'),
    document.getElementById('txtOwnerName'),
    document.getElementById('txtName'),
    document.querySelector('input[name*="txtOwnerName"]'),
    document.querySelector('input[name*="OwnerName"]'),
    document.querySelector('input[name*="EntrepreneurName"]'),
    document.querySelector('input[name*="ApplicantName"]'),
  ].filter(Boolean);

  const nameEl = nameCandidates[0] || null;
  if (nameEl) {
    fields.push({
      fieldKey    : 'entrepreneurName',
      id          : nameEl.id          || null,
      name        : nameEl.name        || null,
      inputType   : nameEl.type        || 'text',
      maxLength   : nameEl.maxLength > 0 ? nameEl.maxLength : null,
      pattern     : nameEl.pattern     || null,
      placeholder : nameEl.placeholder || null,
      required    : nameEl.required,
      label       : findLabel(nameEl)  || 'Name of Entrepreneur / Owner',
      disabled    : nameEl.disabled,
    });
  } else {
    fields.push({
      fieldKey   : 'entrepreneurName',
      id         : 'txtOwnerName',
      name       : 'txtOwnerName',
      inputType  : 'text',
      maxLength  : 100,
      pattern    : '^[A-Za-z ]+$',
      required   : true,
      label      : 'Name of Entrepreneur / Owner',
      scrapedLive: false,
      note       : 'Selector not found – using Udyam-documented attributes',
    });
  }

  // ── Consent Checkbox ──────────────────────────────────────────────────────
  const consentCandidates = [
    document.getElementById('ctl00_ContentPlaceHolder1_chkDeclaration'),
    document.getElementById('ctl00_ContentPlaceHolder1_chkConsent'),
    document.getElementById('chkDeclaration'),
    document.getElementById('chkConsent'),
    document.querySelector('input[type="checkbox"][name*="chkDeclaration"]'),
    document.querySelector('input[type="checkbox"][name*="Declaration"]'),
    document.querySelector('input[type="checkbox"][name*="Consent"]'),
    document.querySelector('input[type="checkbox"]'),
  ].filter(Boolean);

  const consentEl = consentCandidates[0] || null;
  if (consentEl) {
    fields.push({
      fieldKey  : 'consentCheckbox',
      id        : consentEl.id   || null,
      name      : consentEl.name || null,
      inputType : 'checkbox',
      required  : consentEl.required,
      label     : findLabel(consentEl) || 'I hereby consent to use my Aadhaar for Udyam Registration',
      disabled  : consentEl.disabled,
    });
  } else {
    fields.push({
      fieldKey   : 'consentCheckbox',
      id         : 'chkDeclaration',
      name       : 'chkDeclaration',
      inputType  : 'checkbox',
      required   : true,
      label      : 'I hereby consent to use my Aadhaar for Udyam Registration',
      scrapedLive: false,
      note       : 'Selector not found – using Udyam-documented attributes',
    });
  }

  // ── Validate & Generate OTP Button ────────────────────────────────────────
  const btnCandidates = [
    document.getElementById('ctl00_ContentPlaceHolder1_btnGenerateOtp'),
    document.getElementById('ctl00_ContentPlaceHolder1_btnValidateGenerateOTP'),
    document.getElementById('ctl00_ContentPlaceHolder1_btnOtp'),
    document.getElementById('btnGenerateOtp'),
    document.getElementById('btnValidateGenerateOTP'),
    document.getElementById('btnOtp'),
    document.querySelector('input[type="submit"][value*="OTP"]'),
    document.querySelector('button[id*="Otp"]'),
    document.querySelector('input[type="button"][value*="Validate"]'),
  ].filter(Boolean);

  const btnEl = btnCandidates[0] || null;
  if (btnEl) {
    const declaration = document.querySelector('.declaration-text, .consent-text, #lblDeclaration')?.innerText?.trim() || '';
    fields.push({
      fieldKey     : 'validateOtpButton',
      id           : btnEl.id    || null,
      name         : btnEl.name  || null,
      inputType    : btnEl.type  || 'submit',
      value        : btnEl.value || btnEl.innerText || 'Validate and Generate OTP',
      label        : 'Validate and Generate OTP',
      declaration  : declaration || 'I declare that the information is true to the best of my knowledge.',
      disabled     : btnEl.disabled,
    });
  } else {
    fields.push({
      fieldKey     : 'validateOtpButton',
      id           : 'btnGenerateOtp',
      name         : 'btnGenerateOtp',
      inputType    : 'submit',
      value        : 'Validate and Generate OTP',
      label        : 'Validate and Generate OTP',
      declaration  : 'I declare that the information given above is true and correct to the best of my knowledge and belief.',
      scrapedLive  : false,
      note         : 'Selector not found – using Udyam-documented attributes',
    });
  }

  return fields;
}

/**
 * scrapeStep1Aadhaar
 * Main export. Navigates to the Udyam Step 1 page and extracts
 * all Aadhaar-related form field metadata from the live DOM.
 *
 * @param {import('puppeteer').Page} page  – already-open Puppeteer page
 * @returns {Promise<object>}  raw field objects array + page metadata
 */
export default async function scrapeStep1Aadhaar(page) {
  console.log('\n[scrapeStep1] ── Starting Aadhaar step scrape ──');

  return withRetry(async () => {
    // ── 1. Navigate ──────────────────────────────────────────────────────────
    console.log(`[scrapeStep1] Navigating to ${UDYAM_URL}`);
    try {
      await page.goto(UDYAM_URL, {
        waitUntil: 'networkidle2',
        timeout  : SELECTOR_TIMEOUT,
      });
    } catch (navErr) {
      console.warn(`[scrapeStep1] Primary URL failed (${navErr.message}), trying fallback …`);
      await page.goto(UDYAM_FALLBACK_URL, {
        waitUntil: 'networkidle2',
        timeout  : SELECTOR_TIMEOUT,
      });
    }

    // ── 2. Wait for any registration-related form element ────────────────────
    const waitSelectors = [
      '#aspnetForm',
      'form[name="aspnetForm"]',
      '#form1',
      'form',
      'input[type="text"]',
      'input[type="submit"]',
      'button',
    ];

    let formFound = false;
    for (const sel of waitSelectors) {
      try {
        await page.waitForSelector(sel, { timeout: 10_000 });
        formFound = true;
        console.log(`[scrapeStep1] Form anchor found: ${sel}`);
        break;
      } catch {
        // try next
      }
    }

    if (!formFound) {
      throw new Error(
        '[scrapeStep1] Could not find any form element on the page. ' +
        'The portal may be down or the page structure has changed.'
      );
    }

    // ── 3. Extra settle time for async JS (VIEWSTATE, CAPTCHAs, etc.) ────────
    await new Promise((r) => setTimeout(r, 2000));

    // ── 4. Extract fields from live DOM ──────────────────────────────────────
    console.log('[scrapeStep1] Extracting field metadata from live DOM …');
    const rawFields = await page.evaluate(extractStep1Fields);

    // ── 5. Get the page HTML for the Cheerio parser ──────────────────────────
    const html = await page.content();

    // ── 6. Grab page title ───────────────────────────────────────────────────
    const pageTitle = await page.title();

    const liveCount = rawFields.filter((f) => f.scrapedLive !== false).length;
    console.log(
      `[scrapeStep1] Done. ${rawFields.length} fields found (${liveCount} from live DOM).`
    );

    return {
      step     : 1,
      stepTitle: 'Aadhaar Verification & OTP',
      url      : UDYAM_URL,
      pageTitle,
      scrapedAt: new Date().toISOString(),
      rawFields,
      html,          // passed to cheerioParser for deeper parsing
    };
  });
}
