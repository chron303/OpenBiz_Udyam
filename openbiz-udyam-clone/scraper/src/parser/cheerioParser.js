/**
 * cheerioParser.js
 * ─────────────────────────────────────────────────────────────
 * Takes raw HTML (from page.content()) and parses it into a
 * structured array of form field objects using Cheerio.
 *
 * parseForm(html, formSelector?)
 *   → selects all <input>, <select>, <textarea> inside the
 *     target form and extracts: name, id, type, label, required
 *
 * ─────────────────────────────────────────────────────────────
 */

import * as cheerio from 'cheerio';

// Default form selector – targets the main ASP.NET postback form
const DEFAULT_FORM_SELECTOR = 'form#form1, form[name="form1"], form';

// Field types we are interested in
const INTERACTIVE_TYPES = new Set([
  'text', 'email', 'tel', 'number', 'date', 'password',
  'checkbox', 'radio', 'submit', 'button', 'hidden',
  'select', 'textarea',
]);

// Field types to skip (noise)
const SKIP_TYPES = new Set([
  '__viewstate', 'hidden',   // skip ViewState / hidden unless explicitly wanted
]);

/**
 * findLabelText
 * Searches for a label associated with an element:
 *   1. <label for="elId">
 *   2. Wrapping <label>
 *   3. Preceding sibling <label>/<td>
 *   4. Text in the nearest <td> sibling
 *
 * @param {cheerio.CheerioAPI} $
 * @param {cheerio.Element}    el
 * @returns {string}
 */
function findLabelText($, el) {
  const id   = $(el).attr('id');
  const name = $(el).attr('name') || '';

  // 1. <label for="id">
  if (id) {
    const lbl = $(`label[for="${id}"]`).first();
    if (lbl.length) return lbl.text().trim();
  }

  // 2. Wrapping <label>
  const wrapping = $(el).closest('label');
  if (wrapping.length) {
    // Strip out the input's own value from the label text
    return wrapping.clone().children('input, select, textarea').remove().end().text().trim();
  }

  // 3. Preceding sibling <label> or <span> or <th>
  const prev = $(el).prev('label, span, th, b, strong');
  if (prev.length) return prev.text().trim();

  // 4. Nearest <td> predecessor in table layout
  const parentTd = $(el).closest('td');
  if (parentTd.length) {
    const prevTd = parentTd.prev('td, th');
    if (prevTd.length) return prevTd.text().trim();
  }

  // 5. aria-label attribute
  const ariaLabel = $(el).attr('aria-label');
  if (ariaLabel) return ariaLabel.trim();

  // 6. placeholder as last resort
  const placeholder = $(el).attr('placeholder');
  if (placeholder) return placeholder.trim();

  return '';
}

/**
 * parseSelectOptions
 * Extracts option value+text pairs from a <select> element.
 *
 * @param {cheerio.CheerioAPI} $
 * @param {cheerio.Element}    el
 * @returns {Array<{value: string, text: string}>}
 */
function parseSelectOptions($, el) {
  return $(el)
    .find('option')
    .toArray()
    .map((opt) => ({
      value: $(opt).attr('value') || '',
      text : $(opt).text().trim(),
    }))
    .filter((o) => o.text); // drop blank placeholders
}

/**
 * parseRadioOptions
 * Collects all radio inputs sharing the same name to build options.
 *
 * @param {cheerio.CheerioAPI} $
 * @param {cheerio.Element}    el
 * @param {string}             name
 * @returns {Array<{value: string, label: string}>}
 */
function parseRadioOptions($, el, name) {
  return $(`input[type="radio"][name="${name}"]`)
    .toArray()
    .map((r) => ({
      value: $(r).attr('value') || '',
      label: findLabelText($, r),
    }));
}

/**
 * normalizeFieldName
 * Converts ASP.NET-style IDs (e.g. "ctl00$ContentPlaceHolder1$txtPAN")
 * into a clean camelCase key.
 *
 * @param {string} raw
 * @returns {string}
 */
function normalizeFieldName(raw = '') {
  if (!raw) return '';
  // Take the last segment after $ or _
  const segments = raw.split(/[\$_]/);
  const last = segments[segments.length - 1];
  // Convert PascalCase or all-caps to camelCase-friendly
  return last.charAt(0).toLowerCase() + last.slice(1);
}

/**
 * parseForm
 * Main export – parses raw HTML into an array of field descriptor objects.
 *
 * @param {string} html              – full page HTML from page.content()
 * @param {string} [formSelector]   – CSS selector for the target <form>
 * @param {object} [options]
 * @param {boolean} [options.includeHidden=false] – include hidden fields
 * @param {boolean} [options.includeButtons=true] – include submit/button
 * @returns {Array<object>}          – array of field descriptor objects
 */
export function parseForm(html, formSelector = DEFAULT_FORM_SELECTOR, {
  includeHidden = false,
  includeButtons = true,
} = {}) {
  if (!html || html.trim().length === 0) {
    throw new Error('[cheerioParser] Empty HTML received – nothing to parse');
  }

  const $ = cheerio.load(html);

  // ── Find the target form ──────────────────────────────────────────────────
  let $form = $(formSelector).first();
  if (!$form.length) {
    // fallback: use the entire document
    console.warn('[cheerioParser] Target form not found; scanning entire document');
    $form = $('body');
  }

  const seen  = new Set();    // deduplicate by name+id
  const fields = [];

  // ── Process all interactive elements inside the form ─────────────────────
  $form.find('input, select, textarea').each((_, el) => {
    const tag  = el.tagName.toLowerCase();
    const type = ($(el).attr('type') || (tag === 'select' ? 'select' : 'textarea')).toLowerCase();

    // Skip hidden / ViewState unless requested
    if (!includeHidden && type === 'hidden') return;

    // Skip button types unless requested
    if (!includeButtons && (type === 'submit' || type === 'button' || type === 'reset')) return;

    const rawId   = $(el).attr('id')   || '';
    const rawName = $(el).attr('name') || rawId;
    const key     = `${rawName}|${rawId}`;

    // Deduplicate (radio groups appear multiple times)
    if (type !== 'radio' && seen.has(key)) return;
    seen.add(key);

    const fieldName  = normalizeFieldName(rawName || rawId);
    const label      = findLabelText($, el);
    const required   = $(el).is('[required]') ||
                       $(el).attr('required') === 'required' ||
                       $(el).attr('required') === '' ||
                       $(el).data('required') === true;

    const field = {
      fieldKey   : fieldName,
      id         : rawId   || null,
      name       : rawName || null,
      tag,
      inputType  : type,
      maxLength  : parseInt($(el).attr('maxlength'), 10) || null,
      pattern    : $(el).attr('pattern')     || null,
      placeholder: $(el).attr('placeholder') || null,
      required,
      label      : label || null,
      disabled   : $(el).is('[disabled]'),
      readOnly   : $(el).is('[readonly]'),
    };

    // ── Type-specific extras ────────────────────────────────────────────────
    if (tag === 'select') {
      field.options = parseSelectOptions($, el);
      delete field.maxLength;
      delete field.pattern;
      delete field.placeholder;
    }

    if (type === 'radio') {
      field.options = parseRadioOptions($, el, rawName);
    }

    if (type === 'checkbox') {
      field.checked = $(el).is('[checked]');
      delete field.maxLength;
      delete field.pattern;
    }

    if (tag === 'textarea') {
      field.rows = parseInt($(el).attr('rows'), 10) || null;
      field.cols = parseInt($(el).attr('cols'), 10) || null;
    }

    if (type === 'submit' || type === 'button') {
      field.value = $(el).attr('value') || $(el).text().trim() || '';
    }

    fields.push(field);
  });

  if (fields.length === 0) {
    console.warn('[cheerioParser] No interactive fields found in the HTML');
  } else {
    console.log(`[cheerioParser] Parsed ${fields.length} fields from HTML`);
  }

  return fields;
}

export default { parseForm };
