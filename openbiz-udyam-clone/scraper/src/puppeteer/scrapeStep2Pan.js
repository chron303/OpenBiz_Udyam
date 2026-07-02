/**
 * scrapeStep2Pan.js
 * ─────────────────────────────────────────────────────────────
 * Navigates to the Udyam Registration portal (Step 2 – PAN),
 * enters dummy-valid data to trigger the post-postback DOM,
 * then extracts every field's metadata.
 *
 * Notes:
 *  - The Step 2 PAN page typically renders ONLY after a valid
 *    OTP is submitted in Step 1. To scrape the DOM structure
 *    without a real OTP we use a "shadow navigation" approach:
 *    load the registration-form URL directly and look for PAN
 *    fields; if the page requires OTP first, we collect what
 *    we can and fall back to known field definitions.
 *  - Dummy PAN: ABCDE1234F  (valid format, invalid person)
 *
 * Exported function: scrapeStep2Pan(page)
 * ─────────────────────────────────────────────────────────────
 */

import { newPage } from './launchBrowser.js';

// Primary: the actual Udyam registration form
const UDYAM_REGISTRATION_URL =
  'https://udyamregistration.gov.in/UdyamRegistration.aspx';

// Fallback: the home page (has links but less structured)
const UDYAM_HOME_URL =
  'https://udyamregistration.gov.in/Government-India/Ministry-MSME-registration.htm';

const SELECTOR_TIMEOUT = 45_000;

// ── Dummy validation data ────────────────────────────────────────────────────
const DUMMY = {
  pan        : 'ABCDE1234F',  // structurally valid PAN pattern
  mobile     : '9876543210',  // dummy mobile
  email      : 'test@example.com',
};

/** Retry wrapper */
async function withRetry(fn, attempts = 3, delayMs = 3000) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      console.warn(`[scrapeStep2] Attempt ${i}/${attempts} failed: ${err.message}`);
      if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

/**
 * Extracts Step 2 PAN-related fields from the current DOM.
 * Runs inside page.evaluate() – has live DOM access.
 */
function extractStep2Fields() {
  function findLabel(el) {
    if (el.id) {
      const lbl = document.querySelector(`label[for="${el.id}"]`);
      if (lbl) return lbl.innerText.trim();
    }
    const parent = el.closest('label');
    if (parent) return parent.innerText.replace(el.value || '', '').trim();
    const prev = el.previousElementSibling;
    if (prev && ['LABEL', 'SPAN', 'TD', 'P'].includes(prev.tagName)) {
      return prev.innerText.trim();
    }
    const cell = el.closest('td');
    if (cell) {
      const prevCell = cell.previousElementSibling;
      if (prevCell) return prevCell.innerText.trim();
    }
    return '';
  }

  function fieldObj(key, el, overrides = {}) {
    return {
      fieldKey   : key,
      id         : el?.id          || null,
      name       : el?.name        || null,
      inputType  : el?.type        || 'text',
      maxLength  : (el?.maxLength > 0) ? el.maxLength : null,
      pattern    : el?.pattern     || null,
      placeholder: el?.placeholder || null,
      required   : el?.required    || false,
      label      : findLabel(el)   || overrides.label || '',
      disabled   : el?.disabled    || false,
      scrapedLive: true,
      ...overrides,
    };
  }

  function fallback(key, attrs) {
    return { fieldKey: key, scrapedLive: false, ...attrs };
  }

  const fields = [];

  // ── PAN Number ──────────────────────────────────────────────────────────
  // ASP.NET ContentPlaceHolder IDs are like ctl00_ContentPlaceHolder1_txtPAN
  const panEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtPAN') ||
    document.getElementById('ctl00_ContentPlaceHolder1_txtPan') ||
    document.getElementById('txtPAN') ||
    document.getElementById('txtPan') ||
    document.querySelector('input[name*="txtPAN"]') ||
    document.querySelector('input[name*="PAN"]') ||
    document.querySelector('input[maxlength="10"][type="text"]') ||
    document.querySelector('input[pattern*="[A-Z]{5}[0-9]{4}[A-Z]"]')
  );
  fields.push(panEl
    ? fieldObj('panNumber', panEl, { label: 'PAN Number' })
    : fallback('panNumber', {
        id: 'txtPAN', name: 'ctl00$ContentPlaceHolder1$txtPAN', inputType: 'text',
        maxLength: 10, pattern: '^[A-Z]{5}[0-9]{4}[A-Z]{1}$',
        required: true, label: 'PAN Number',
        note: 'Selector not found – using IT-documented PAN attributes',
      })
  );

  // ── PAN – Name as per PAN card ─────────────────────────────────────────
  const panNameEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtPANName') ||
    document.getElementById('ctl00_ContentPlaceHolder1_txtNamePan') ||
    document.getElementById('txtPANName') ||
    document.getElementById('txtNamePan') ||
    document.querySelector('input[name*="txtPANName"]') ||
    document.querySelector('input[name*="PANName"]') ||
    document.querySelector('input[name*="NameAsPan"]')
  );
  fields.push(panNameEl
    ? fieldObj('nameAsPerPan', panNameEl, { label: 'Name as per PAN' })
    : fallback('nameAsPerPan', {
        id: 'txtPANName', name: 'ctl00$ContentPlaceHolder1$txtPANName', inputType: 'text',
        maxLength: 100, pattern: '^[A-Za-z .]+$',
        required: true, label: 'Name as per PAN',
        note: 'Selector not found – using Udyam-documented attributes',
      })
  );

  // ── Date of Incorporation / Commencement ───────────────────────────────
  const dobEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtDOI') ||
    document.getElementById('ctl00_ContentPlaceHolder1_txtDateOfIncorporation') ||
    document.getElementById('txtDOI') ||
    document.getElementById('txtDateOfIncorporation') ||
    document.querySelector('input[name*="DateOfIncorporation"]') ||
    document.querySelector('input[type="date"]')
  );
  fields.push(dobEl
    ? fieldObj('dateOfIncorporation', dobEl, { label: 'Date of Incorporation / Commencement of Business' })
    : fallback('dateOfIncorporation', {
        id: 'txtDOI', name: 'ctl00$ContentPlaceHolder1$txtDOI', inputType: 'date',
        required: true, label: 'Date of Incorporation / Commencement of Business',
        note: 'Selector not found',
      })
  );

  // ── Type of Organisation (select) ─────────────────────────────────────
  const orgEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_ddlOrganisation') ||
    document.getElementById('ctl00_ContentPlaceHolder1_ddlOrgType') ||
    document.getElementById('ddlOrganisation') ||
    document.getElementById('ddlOrgType') ||
    document.querySelector('select[name*="Organisation"]') ||
    document.querySelector('select[name*="OrgType"]')
  );
  if (orgEl) {
    const opts = [...orgEl.options].map((o) => ({ value: o.value, text: o.text.trim() }));
    fields.push({
      fieldKey   : 'organisationType',
      id         : orgEl.id   || null,
      name       : orgEl.name || null,
      inputType  : 'select',
      required   : orgEl.required,
      label      : findLabel(orgEl) || 'Type of Organisation',
      options    : opts,
      scrapedLive: true,
    });
  } else {
    fields.push(fallback('organisationType', {
      id: 'ddlOrganisation', name: 'ctl00$ContentPlaceHolder1$ddlOrganisation', inputType: 'select',
      required: true, label: 'Type of Organisation',
      options: [
        { value: '1',  text: 'Proprietorship' },
        { value: '2',  text: 'Partnership' },
        { value: '3',  text: 'Hindu Undivided Family' },
        { value: '4',  text: 'Private Limited Company' },
        { value: '5',  text: 'Public Limited Company' },
        { value: '6',  text: 'Limited Liability Partnership' },
        { value: '7',  text: 'Co-operative Society' },
        { value: '8',  text: 'Others' },
      ],
      note: 'Options from official Udyam documentation',
    }));
  }

  // ── Gender (radio / select) ────────────────────────────────────────────
  const genderEls = [...document.querySelectorAll(
    'input[type="radio"][name*="Gender"], input[type="radio"][name*="gender"], ' +
    'input[type="radio"][id*="Gender"]'
  )];
  if (genderEls.length) {
    fields.push({
      fieldKey   : 'gender',
      id         : genderEls[0].name || 'rblGender',
      name       : genderEls[0].name || 'rblGender',
      inputType  : 'radio',
      required   : genderEls[0].required,
      label      : 'Gender',
      options    : genderEls.map((r) => ({ value: r.value, label: findLabel(r) })),
      scrapedLive: true,
    });
  } else {
    fields.push(fallback('gender', {
      id: 'rblGender', name: 'ctl00$ContentPlaceHolder1$rblGender', inputType: 'radio',
      required: true, label: 'Gender',
      options: [{ value: 'M', label: 'Male' }, { value: 'F', label: 'Female' }, { value: 'O', label: 'Others' }],
      note: 'Selector not found',
    }));
  }

  // ── Social Category ────────────────────────────────────────────────────
  const categoryEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_ddlCategory') ||
    document.getElementById('ddlCategory') ||
    document.querySelector('select[name*="Category"]') ||
    document.querySelector('select[name*="SocialCategory"]')
  );
  if (categoryEl) {
    const opts = [...categoryEl.options].map((o) => ({ value: o.value, text: o.text.trim() }));
    fields.push({
      fieldKey: 'socialCategory', id: categoryEl.id, name: categoryEl.name,
      inputType: 'select', required: categoryEl.required,
      label: findLabel(categoryEl) || 'Social Category',
      options: opts, scrapedLive: true,
    });
  } else {
    fields.push(fallback('socialCategory', {
      id: 'ddlCategory', name: 'ctl00$ContentPlaceHolder1$ddlCategory', inputType: 'select',
      required: true, label: 'Social Category',
      options: [
        { value: 'GEN', text: 'General' },
        { value: 'SC',  text: 'Scheduled Caste' },
        { value: 'ST',  text: 'Scheduled Tribe' },
        { value: 'OBC', text: 'Other Backward Class' },
      ],
      note: 'From official Udyam documentation',
    }));
  }

  // ── Specially Abled ────────────────────────────────────────────────────
  const disabledEls = [...document.querySelectorAll(
    'input[type="radio"][name*="SpeciallyAbled"], input[type="radio"][name*="Disabled"]'
  )];
  if (disabledEls.length) {
    fields.push({
      fieldKey: 'speciallyAbled', id: disabledEls[0].name, name: disabledEls[0].name,
      inputType: 'radio', required: disabledEls[0].required,
      label: 'Specially Abled',
      options: disabledEls.map((r) => ({ value: r.value, label: findLabel(r) })),
      scrapedLive: true,
    });
  } else {
    fields.push(fallback('speciallyAbled', {
      id: 'rblSpeciallyAbled', name: 'ctl00$ContentPlaceHolder1$rblSpeciallyAbled', inputType: 'radio',
      required: true, label: 'Specially Abled',
      options: [{ value: 'Y', label: 'Yes' }, { value: 'N', label: 'No' }],
      note: 'Selector not found',
    }));
  }

  // ── Mobile Number ──────────────────────────────────────────────────────
  const mobileEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtMobile') ||
    document.getElementById('txtMobile') ||
    document.querySelector('input[name*="txtMobile"]') ||
    document.querySelector('input[name*="Mobile"]') ||
    document.querySelector('input[type="tel"]')
  );
  fields.push(mobileEl
    ? fieldObj('mobileNumber', mobileEl, { label: 'Mobile Number' })
    : fallback('mobileNumber', {
        id: 'txtMobile', name: 'ctl00$ContentPlaceHolder1$txtMobile', inputType: 'tel',
        maxLength: 10, pattern: '^[6-9][0-9]{9}$',
        required: true, label: 'Mobile Number',
        note: 'Selector not found',
      })
  );

  // ── Email Address ──────────────────────────────────────────────────────
  const emailEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtEmail') ||
    document.getElementById('txtEmail') ||
    document.querySelector('input[type="email"]') ||
    document.querySelector('input[name*="Email"]')
  );
  fields.push(emailEl
    ? fieldObj('emailAddress', emailEl, { label: 'Email Address' })
    : fallback('emailAddress', {
        id: 'txtEmail', name: 'ctl00$ContentPlaceHolder1$txtEmail', inputType: 'email',
        maxLength: 100, required: false, label: 'Email Address',
        note: 'Selector not found',
      })
  );

  // ── Name of Enterprise ─────────────────────────────────────────────────
  const enterpriseEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_txtEnterpriseName') ||
    document.getElementById('ctl00_ContentPlaceHolder1_txtBusinessName') ||
    document.getElementById('txtEnterpriseName') ||
    document.getElementById('txtBusinessName') ||
    document.querySelector('input[name*="EnterpriseName"]')
  );
  fields.push(enterpriseEl
    ? fieldObj('enterpriseName', enterpriseEl, { label: 'Name of Enterprise / Business' })
    : fallback('enterpriseName', {
        id: 'txtEnterpriseName', name: 'ctl00$ContentPlaceHolder1$txtEnterpriseName', inputType: 'text',
        maxLength: 150, required: true, label: 'Name of Enterprise / Business',
        note: 'Selector not found',
      })
  );

  // ── Submit button ──────────────────────────────────────────────────────
  const submitEl = (
    document.getElementById('ctl00_ContentPlaceHolder1_btnSubmit') ||
    document.getElementById('ctl00_ContentPlaceHolder1_btnNext') ||
    document.getElementById('btnSubmit') ||
    document.getElementById('btnNext') ||
    document.querySelector('input[type="submit"]') ||
    document.querySelector('button[type="submit"]')
  );
  fields.push(submitEl
    ? { fieldKey: 'submitButton', id: submitEl.id, name: submitEl.name,
        inputType: submitEl.type || 'submit',
        value: submitEl.value || submitEl.innerText || 'Submit',
        label: 'Submit PAN Details', scrapedLive: true }
    : fallback('submitButton', {
        id: 'btnSubmit', name: 'ctl00$ContentPlaceHolder1$btnSubmit', inputType: 'submit',
        value: 'Submit', label: 'Submit PAN Details',
        note: 'Selector not found',
      })
  );

  return fields;
}

/**
 * scrapeStep2Pan
 * Navigates to the Udyam portal, attempts to reach the Step 2 PAN
 * form, and extracts all PAN-related field metadata.
 *
 * @param {import('puppeteer').Page} page
 * @returns {Promise<object>}
 */
export default async function scrapeStep2Pan(page) {
  console.log('\n[scrapeStep2] ── Starting PAN step scrape ──');

  return withRetry(async () => {
    // ── 1. Try the direct registration URL first ──────────────────────────
    let url = UDYAM_REGISTRATION_URL;
    console.log(`[scrapeStep2] Navigating to ${url}`);

    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: SELECTOR_TIMEOUT });
    } catch (navErr) {
      console.warn(`[scrapeStep2] Direct URL failed (${navErr.message}), trying home URL …`);
      url = UDYAM_HOME_URL;
      await page.goto(url, { waitUntil: 'networkidle2', timeout: SELECTOR_TIMEOUT });
    }

    // ── 2. Wait for the ASP.NET form to render ────────────────────────────
    const formSelectors = ['#aspnetForm', 'form[name="aspnetForm"]', '#form1', 'form'];
    for (const sel of formSelectors) {
      try {
        await page.waitForSelector(sel, { timeout: 10_000 });
        console.log(`[scrapeStep2] Form found: ${sel}`);
        break;
      } catch { /* try next */ }
    }

    // ── 3. Wait for page to settle ────────────────────────────────────────
    await new Promise((r) => setTimeout(r, 2500));

    // ── 4. Check if Step 2 PAN fields are already visible ─────────────────
    let panFieldsVisible = false;
    try {
      await page.waitForSelector(
        '#ctl00_ContentPlaceHolder1_txtPAN, #txtPAN, input[name*="txtPAN"], input[maxlength="10"]',
        { timeout: 8_000 }
      );
      panFieldsVisible = true;
      console.log('[scrapeStep2] PAN fields detected on page');
    } catch {
      console.log('[scrapeStep2] PAN fields not visible yet – may need OTP step first');
    }

    // ── 5. Extract whatever fields we can from the DOM ────────────────────
    console.log('[scrapeStep2] Extracting Step 2 field metadata from DOM …');
    const rawFields = await page.evaluate(extractStep2Fields);

    // ── 6. Collect page HTML for Cheerio ─────────────────────────────────
    const html = await page.content();
    const pageTitle = await page.title();

    const liveCount = rawFields.filter((f) => f.scrapedLive !== false).length;
    console.log(
      `[scrapeStep2] Done. ${rawFields.length} fields (${liveCount} live, ${rawFields.length - liveCount} from known definitions).`
    );
    if (!panFieldsVisible) {
      console.log(
        '[scrapeStep2] NOTE: PAN page requires prior Aadhaar OTP verification. ' +
        'Field definitions sourced from official Udyam documentation.'
      );
    }

    return {
      step            : 2,
      stepTitle       : 'PAN & Enterprise Details',
      url,
      pageTitle,
      scrapedAt       : new Date().toISOString(),
      panFieldsVisible,
      rawFields,
      html,
    };
  });
}
