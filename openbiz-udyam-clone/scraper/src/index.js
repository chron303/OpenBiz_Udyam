/**
 * index.js  –  Udyam Scraper Orchestrator
 * ─────────────────────────────────────────────────────────────
 * Runs the full scraping pipeline:
 *   Step 1 → scrape (Puppeteer) → parse (Cheerio) → build + save schema
 *   Step 2 → scrape (Puppeteer) → parse (Cheerio) → if success build + save
 *                                                  → else save fallback schema
 *
 * Usage:  node src/index.js
 * ─────────────────────────────────────────────────────────────
 */

import { launchBrowser, newPage, closeBrowser } from './puppeteer/launchBrowser.js';
import scrapeStep1Aadhaar                        from './puppeteer/scrapeStep1Aadhaar.js';
import scrapeStep2Pan                            from './puppeteer/scrapeStep2Pan.js';
import { parseForm }                             from './parser/cheerioParser.js';
import { buildSchema, saveSchema }               from './schema/buildSchema.js';

// ── Summary tracker ────────────────────────────────────────────────────────
const summary = {
  step1 : { scraped: false, parsedFields: 0, schemaPath: null, error: null },
  step2 : { scraped: false, parsedFields: 0, schemaPath: null, error: null },
};

/**
 * mergeFields
 * Combines Puppeteer raw fields with Cheerio-parsed fields.
 * Cheerio fields can fill in labels / attributes missed by Puppeteer.
 *
 * @param {object[]} puppeteerFields
 * @param {object[]} cheerioFields
 * @returns {object[]}
 */
function mergeFields(puppeteerFields, cheerioFields) {
  const merged = [...puppeteerFields];

  for (const cf of cheerioFields) {
    // Check if Cheerio found a field not already in Puppeteer results
    const exists = merged.some(
      (pf) =>
        (pf.id   && pf.id   === cf.id) ||
        (pf.name && pf.name === cf.name)
    );

    if (!exists) {
      merged.push({ ...cf, source: 'cheerio-only' });
    } else {
      // Enrich existing Puppeteer fields with Cheerio data (labels, options)
      const idx = merged.findIndex(
        (pf) =>
          (pf.id   && pf.id   === cf.id) ||
          (pf.name && pf.name === cf.name)
      );
      if (idx >= 0) {
        if (!merged[idx].label && cf.label) {
          merged[idx].label = cf.label;
        }
        if (!merged[idx].options && cf.options?.length) {
          merged[idx].options = cf.options;
        }
      }
    }
  }

  return merged;
}

// ─────────────────────────────────────────────────────────────────────────────
// STEP 1  –  Aadhaar scrape
// ─────────────────────────────────────────────────────────────────────────────
async function runStep1(browser) {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║   STEP 1 – Aadhaar Verification Form     ║');
  console.log('╚══════════════════════════════════════════╝');

  const page = await newPage(browser, { blockResources: true });

  try {
    // 1. Scrape live DOM via Puppeteer
    const step1Result = await scrapeStep1Aadhaar(page);

    // 2. Parse the rendered HTML via Cheerio
    let cheerioFields = [];
    try {
      cheerioFields = parseForm(step1Result.html);
    } catch (parseErr) {
      console.warn(`[step1] Cheerio parse warning: ${parseErr.message}`);
    }

    // 3. Merge Puppeteer + Cheerio fields
    const mergedFields = mergeFields(step1Result.rawFields, cheerioFields);

    // 4. Build the clean schema
    const schema = buildSchema(
      step1Result.step,
      step1Result.stepTitle,
      mergedFields
    );

    // 5. Save to output/step1_schema.json
    const outPath = saveSchema(schema);

    summary.step1.scraped      = true;
    summary.step1.parsedFields = schema.fieldCount;
    summary.step1.schemaPath   = outPath;

    console.log(`[step1] ✔  Schema saved: ${outPath}`);
    return schema;

  } catch (err) {
    console.error(`[step1] ✖  Error: ${err.message}`);
    summary.step1.error = err.message;

    // Save a minimal fallback schema so the pipeline doesn't completely fail
    try {
      const fallback = buildSchema(1, 'Aadhaar Verification & OTP', [
        { fieldKey: 'aadhaarNumber', id: 'txtAadhaar', name: 'txtAadhaar',
          inputType: 'text', maxLength: 12, pattern: '^[2-9]{1}[0-9]{11}$',
          required: true, label: 'Aadhaar Number', scrapedLive: false },
        { fieldKey: 'entrepreneurName', id: 'txtOwnerName', name: 'txtOwnerName',
          inputType: 'text', maxLength: 100, required: true,
          label: 'Name of Entrepreneur / Owner', scrapedLive: false },
        { fieldKey: 'consentCheckbox', id: 'chkDeclaration', name: 'chkDeclaration',
          inputType: 'checkbox', required: true,
          label: 'I hereby consent to use my Aadhaar for Udyam Registration',
          scrapedLive: false },
      ]);
      const outPath = saveSchema(fallback);
      summary.step1.schemaPath = outPath;
      console.log(`[step1] Fallback schema saved: ${outPath}`);
    } catch (fbErr) {
      console.error(`[step1] Fallback save failed: ${fbErr.message}`);
    }

    return null;
  } finally {
    await page.close().catch(() => {});
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// STEP 2  –  PAN scrape
// ─────────────────────────────────────────────────────────────────────────────
async function runStep2(browser) {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║   STEP 2 – PAN & Enterprise Details      ║');
  console.log('╚══════════════════════════════════════════╝');

  const page = await newPage(browser, { blockResources: true });

  try {
    // 1. Scrape live DOM via Puppeteer
    const step2Result = await scrapeStep2Pan(page);

    // 2. Parse rendered HTML via Cheerio
    let cheerioFields = [];
    try {
      cheerioFields = parseForm(step2Result.html);
    } catch (parseErr) {
      console.warn(`[step2] Cheerio parse warning: ${parseErr.message}`);
    }

    // 3. Merge fields
    const mergedFields = mergeFields(step2Result.rawFields, cheerioFields);

    // 4. If we got live PAN fields, build a rich schema
    //    If not, build from fallback definitions (which are still useful)
    const schema = buildSchema(
      step2Result.step,
      step2Result.stepTitle,
      mergedFields
    );

    if (!step2Result.panFieldsVisible) {
      schema.warning =
        'PAN fields were not visible in the live DOM. ' +
        'This is expected – Step 2 requires a valid Aadhaar OTP from Step 1. ' +
        'Field definitions are sourced from official Udyam documentation.';
    }

    // 5. Save to output/step2_schema.json
    const outPath = saveSchema(schema);

    summary.step2.scraped      = true;
    summary.step2.parsedFields = schema.fieldCount;
    summary.step2.schemaPath   = outPath;

    console.log(`[step2] ✔  Schema saved: ${outPath}`);
    return schema;

  } catch (err) {
    console.error(`[step2] ✖  Error: ${err.message}`);
    summary.step2.error = err.message;

    // Save fallback Step 2 schema
    try {
      const fallback = buildSchema(2, 'PAN & Enterprise Details', [
        { fieldKey: 'panNumber', id: 'txtPAN', name: 'txtPAN',
          inputType: 'text', maxLength: 10, pattern: '^[A-Z]{5}[0-9]{4}[A-Z]{1}$',
          required: true, label: 'PAN Number', scrapedLive: false },
        { fieldKey: 'nameAsPerPan', id: 'txtPANName', name: 'txtPANName',
          inputType: 'text', maxLength: 100, required: true,
          label: 'Name as per PAN', scrapedLive: false },
        { fieldKey: 'mobileNumber', id: 'txtMobile', name: 'txtMobile',
          inputType: 'tel', maxLength: 10, pattern: '^[6-9][0-9]{9}$',
          required: true, label: 'Mobile Number', scrapedLive: false },
        { fieldKey: 'emailAddress', id: 'txtEmail', name: 'txtEmail',
          inputType: 'email', maxLength: 100, required: false,
          label: 'Email Address', scrapedLive: false },
        { fieldKey: 'enterpriseName', id: 'txtEnterpriseName', name: 'txtEnterpriseName',
          inputType: 'text', maxLength: 150, required: true,
          label: 'Name of Enterprise / Business', scrapedLive: false },
        { fieldKey: 'organisationType', id: 'ddlOrganisation', name: 'ddlOrganisation',
          inputType: 'select', required: true, label: 'Type of Organisation',
          scrapedLive: false,
          options: [
            { value: '1', text: 'Proprietorship' },
            { value: '2', text: 'Partnership' },
            { value: '4', text: 'Private Limited Company' },
            { value: '6', text: 'Limited Liability Partnership' },
            { value: '8', text: 'Others' },
          ] },
      ]);
      fallback.warning =
        'Scrape failed. Field definitions sourced from official Udyam documentation.';
      const outPath = saveSchema(fallback);
      summary.step2.schemaPath = outPath;
      console.log(`[step2] Fallback schema saved: ${outPath}`);
    } catch (fbErr) {
      console.error(`[step2] Fallback save failed: ${fbErr.message}`);
    }

    return null;
  } finally {
    await page.close().catch(() => {});
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║   Udyam Registration Form Scraper v1.0   ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log(`Started at: ${new Date().toISOString()}\n`);

  const browser = await launchBrowser({ headless: false });

  try {
    await runStep1(browser);
    await runStep2(browser);
  } finally {
    await closeBrowser(browser);
  }

  // ── Print final summary ─────────────────────────────────────────────────
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║               SCRAPE SUMMARY             ║');
  console.log('╚══════════════════════════════════════════╝');

  for (const [stepKey, info] of Object.entries(summary)) {
    const step = stepKey.toUpperCase();
    if (info.scraped) {
      console.log(`  ${step}:`);
      console.log(`    ✔  Auto-scraped: yes`);
      console.log(`    ✔  Fields built: ${info.parsedFields}`);
      console.log(`    ✔  Output file : ${info.schemaPath}`);
    } else {
      console.log(`  ${step}:`);
      console.log(`    ✖  Auto-scraped: no`);
      console.log(`    ℹ  Reason: ${info.error || 'unknown'}`);
      if (info.schemaPath) {
        console.log(`    ✔  Fallback schema saved: ${info.schemaPath}`);
      }
    }
  }

  console.log(`\nCompleted at: ${new Date().toISOString()}`);
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
