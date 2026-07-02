/**
 * buildSchema.js
 * ─────────────────────────────────────────────────────────────
 * Converts raw scraped + parsed fields into a clean, final
 * JSON schema object and writes it to scraper/output/.
 *
 * Exports:
 *   buildSchema(step, title, rawFields) → schema object
 *   saveSchema(schemaObject)            → writes JSON to output/
 * ─────────────────────────────────────────────────────────────
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// ── Resolve the output directory relative to this file ───────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const OUTPUT_DIR = path.resolve(__dirname, '../../output');

// ── Known Regex overrides (UIDAI / CBDT / Udyam standards) ───────────────────
const REGEX_OVERRIDES = {
  // Aadhaar: 12 digits, first digit 2-9 (per UIDAI spec)
  aadhaarNumber: {
    pattern    : '^[2-9]{1}[0-9]{11}$',
    description: 'Aadhaar number: 12 digits, first digit between 2-9',
    minLength  : 12,
    maxLength  : 12,
  },

  // PAN: AAAAA9999A (5 alpha + 4 numeric + 1 alpha, all uppercase)
  panNumber: {
    pattern    : '^[A-Z]{5}[0-9]{4}[A-Z]{1}$',
    description: 'PAN: 5 uppercase letters, 4 digits, 1 uppercase letter',
    minLength  : 10,
    maxLength  : 10,
  },

  // Name fields: letters, spaces, dots, hyphens
  entrepreneurName: {
    pattern    : "^[A-Za-z][A-Za-z .'-]{1,98}[A-Za-z]$",
    description: 'Full name: letters, spaces, dots, hyphens; 2-100 chars',
    minLength  : 2,
    maxLength  : 100,
  },
  nameAsPerPan: {
    pattern    : "^[A-Za-z][A-Za-z .'-]{1,98}[A-Za-z]$",
    description: 'Name as per PAN card: letters, spaces, dots; 2-100 chars',
    minLength  : 2,
    maxLength  : 100,
  },
  enterpriseName: {
    pattern    : '^[A-Za-z0-9][A-Za-z0-9 .,&()\'/-]{0,148}$',
    description: 'Enterprise name: alphanumeric + common punctuation; max 150 chars',
    minLength  : 1,
    maxLength  : 150,
  },

  // Mobile: Indian mobile (starts 6-9, 10 digits)
  mobileNumber: {
    pattern    : '^[6-9][0-9]{9}$',
    description: 'Indian mobile number: starts 6-9, total 10 digits',
    minLength  : 10,
    maxLength  : 10,
  },

  // Email: standard email format
  emailAddress: {
    pattern    : '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
    description: 'Valid email address',
    maxLength  : 100,
  },
};

// ── Human-readable display name map ──────────────────────────────────────────
const DISPLAY_NAMES = {
  aadhaarNumber       : 'Aadhaar Number',
  entrepreneurName    : 'Name of Entrepreneur / Owner',
  consentCheckbox     : 'Consent Declaration',
  validateOtpButton   : 'Validate & Generate OTP',
  panNumber           : 'PAN Number',
  nameAsPerPan        : 'Name as per PAN',
  dateOfIncorporation : 'Date of Incorporation / Commencement',
  organisationType    : 'Type of Organisation',
  gender              : 'Gender',
  socialCategory      : 'Social Category',
  speciallyAbled      : 'Specially Abled',
  mobileNumber        : 'Mobile Number',
  emailAddress        : 'Email Address',
  enterpriseName      : 'Name of Enterprise / Business',
  submitButton        : 'Submit',
};

// ── Field type → JSON Schema "type" mapping ───────────────────────────────────
const INPUT_TYPE_TO_JSON = {
  text    : 'string',
  email   : 'string',
  tel     : 'string',
  number  : 'number',
  date    : 'string',
  password: 'string',
  checkbox: 'boolean',
  radio   : 'string',
  select  : 'string',
  textarea: 'string',
  submit  : null,   // buttons are not data fields
  button  : null,
};

/**
 * buildField
 * Converts a single raw field object into a clean schema field entry.
 *
 * @param {object} raw  – raw field from Puppeteer / Cheerio
 * @returns {object|null}
 */
function buildField(raw) {
  const key = raw.fieldKey;

  // Skip buttons and non-data elements from the schema
  const skipTypes = new Set(['submit', 'button', 'reset']);
  if (skipTypes.has(raw.inputType)) return null;

  const jsonType = INPUT_TYPE_TO_JSON[raw.inputType] ?? 'string';
  const override = REGEX_OVERRIDES[key] || {};

  const field = {
    fieldKey   : key,
    label      : DISPLAY_NAMES[key] || raw.label || key,
    type       : jsonType,
    inputType  : raw.inputType,
    required   : raw.required || false,
  };

  // ── String fields ────────────────────────────────────────────────────────
  if (jsonType === 'string') {
    if (override.pattern) field.pattern = override.pattern;
    else if (raw.pattern)  field.pattern = raw.pattern;

    if (override.description) field.patternDescription = override.description;

    const minL = override.minLength ?? null;
    const maxL = override.maxLength ?? raw.maxLength ?? null;
    if (minL) field.minLength = minL;
    if (maxL) field.maxLength = maxL;

    if (raw.placeholder) field.placeholder = raw.placeholder;
  }

  // ── Select / Radio options ───────────────────────────────────────────────
  if (raw.options && raw.options.length > 0) {
    field.options = raw.options;
    // Also add an enum list for validation tooling
    field.enum = raw.options.map((o) => o.value || o.text);
  }

  // ── Checkbox / Consent ───────────────────────────────────────────────────
  if (raw.inputType === 'checkbox') {
    field.type = 'boolean';
    if (raw.label) field.consentText = raw.label;
  }

  // ── DOM identifiers (useful for frontend form builder) ───────────────────
  field.domId   = raw.id   || null;
  field.domName = raw.name || null;

  // ── Provenance ───────────────────────────────────────────────────────────
  field.scrapedLive = raw.scrapedLive !== false;
  if (raw.note) field.note = raw.note;

  return field;
}

/**
 * buildSchema
 * Converts raw fields from Puppeteer + Cheerio into the final clean
 * JSON schema object.
 *
 * @param {number}   step       – 1 or 2
 * @param {string}   title      – human-readable step title
 * @param {object[]} rawFields  – combined raw fields from scraper + parser
 * @returns {object}             – final schema object
 */
export function buildSchema(step, title, rawFields) {
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new Error(`[buildSchema] rawFields must be a non-empty array (step ${step})`);
  }

  const builtFields = rawFields
    .map(buildField)
    .filter(Boolean);                  // remove nulls (button fields, etc.)

  // Deduplicate by fieldKey (Cheerio + Puppeteer may both capture the same field)
  const seen = new Set();
  const deduped = builtFields.filter((f) => {
    if (seen.has(f.fieldKey)) return false;
    seen.add(f.fieldKey);
    return true;
  });

  const schema = {
    $schema    : 'https://json-schema.org/draft/2020-12/schema',
    title,
    step,
    generatedAt: new Date().toISOString(),
    source     : 'https://udyamregistration.gov.in',
    fields     : deduped,
    fieldCount : deduped.length,
    metadata   : {
      scrapedLive : deduped.filter((f) => f.scrapedLive).length,
      fromFallback: deduped.filter((f) => !f.scrapedLive).length,
      regexSource : 'UIDAI / CBDT / Udyam Official Documentation',
    },
  };

  console.log(
    `[buildSchema] Step ${step} schema built → ${deduped.length} fields ` +
    `(${schema.metadata.scrapedLive} live, ${schema.metadata.fromFallback} fallback)`
  );

  return schema;
}

/**
 * saveSchema
 * Writes a schema object as formatted JSON to scraper/output/.
 *
 * @param {object} schema  – from buildSchema()
 * @returns {string}        – absolute path to the written file
 */
export function saveSchema(schema) {
  if (!schema || typeof schema.step !== 'number') {
    throw new Error('[saveSchema] Invalid schema object – must have a numeric "step" property');
  }

  // Ensure output dir exists
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const filename  = `step${schema.step}_schema.json`;
  const filepath  = path.join(OUTPUT_DIR, filename);
  const jsonStr   = JSON.stringify(schema, null, 2);

  fs.writeFileSync(filepath, jsonStr, 'utf8');
  console.log(`[saveSchema] Written → ${filepath}  (${jsonStr.length} bytes)`);

  return filepath;
}

export default { buildSchema, saveSchema };
