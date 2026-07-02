# Udyam Registration Scraper

> **Automated web scraper** that extracts Udyam Registration form field metadata
> from the official Indian Government portal and generates clean JSON schemas.

---

## Overview

This scraper navigates the live [Udyam Registration portal](https://udyamregistration.gov.in)
using **Puppeteer** (headless Chrome), extracts form field attributes from the live DOM,
parses the rendered HTML using **Cheerio**, and converts everything into clean, validated
JSON schemas saved to `output/`.

### Why two parsers?

| Layer | Tool | Purpose |
|---|---|---|
| DOM Scraper | Puppeteer | Gets live attributes (`id`, `name`, `maxLength`, `pattern`) from JavaScript-rendered pages |
| HTML Parser | Cheerio | Parses the rendered HTML to catch labels, options, and fields missed by Puppeteer |
| Schema Builder | Custom | Merges both, applies UIDAI/PAN regex overrides, deduplicates, and writes JSON |

---

## Output Files

| File | Description |
|---|---|
| `output/step1_schema.json` | Aadhaar number, entrepreneur name, consent checkbox, OTP button |
| `output/step2_schema.json` | PAN number, enterprise details, organisation type, mobile, email |

---

## Project Structure

```
scraper/
├── src/
│   ├── puppeteer/
│   │   ├── launchBrowser.js        # Browser setup, resource blocking, stealth mode
│   │   ├── scrapeStep1Aadhaar.js   # Navigates + extracts Step 1 Aadhaar form fields
│   │   └── scrapeStep2Pan.js       # Navigates + extracts Step 2 PAN form fields
│   ├── parser/
│   │   └── cheerioParser.js        # Parses raw HTML → field objects
│   ├── schema/
│   │   └── buildSchema.js          # Converts raw fields → clean JSON schema + saves output
│   └── index.js                    # Orchestrator: runs full scrape → parse → schema pipeline
├── output/
│   ├── step1_schema.json           # Auto-generated Step 1 schema
│   └── step2_schema.json           # Auto-generated Step 2 schema
├── package.json
└── README.md
```

---

## Installation

```bash
cd scraper
npm install
```

Requires **Node.js >= 18.0.0** (for native ESM support).

---

## Usage

### Run the full pipeline (Step 1 + Step 2)

```bash
node src/index.js
# or
npm run scrape
```

### Run a single step

```bash
npm run scrape:step1   # Step 1 only (Aadhaar)
npm run scrape:step2   # Step 2 only (PAN)
```

---

## How It Works

### Step 1 – Aadhaar

1. Puppeteer navigates to `udyamregistration.gov.in`
2. Waits for form elements to appear (with retry logic)
3. Extracts: Aadhaar input, Entrepreneur Name input, Consent Checkbox, OTP Button
4. Returns page HTML + raw fields
5. Cheerio re-parses the HTML to catch any missed fields/labels
6. `buildSchema` merges + applies UIDAI Aadhaar regex override
7. Schema saved to `output/step1_schema.json`

### Step 2 – PAN

1. Puppeteer navigates to the registration URL
2. Checks if PAN fields are visible (they require OTP from Step 1 to be fully active)
3. Extracts whatever fields are available in the DOM
4. Falls back to official Udyam documentation field definitions if the page requires OTP
5. Cheerio parses the HTML for additional fields
6. `buildSchema` merges + applies PAN regex override (CBDT format)
7. Schema saved to `output/step2_schema.json`

> **Note:** Step 2 full live-DOM scraping requires a valid Aadhaar OTP (Step 1 completion).
> The scraper handles this gracefully — it always produces a valid schema, either from
> live DOM data or from official Udyam documentation fallbacks.

---

## Regex Patterns Applied

| Field | Pattern | Source |
|---|---|---|
| Aadhaar Number | `^[2-9]{1}[0-9]{11}$` | UIDAI specification |
| PAN Number | `^[A-Z]{5}[0-9]{4}[A-Z]{1}$` | CBDT / Income Tax format |
| Mobile Number | `^[6-9][0-9]{9}$` | TRAI Indian mobile |
| Email | Standard RFC pattern | — |
| Name (Entrepreneur/PAN) | `^[A-Za-z][A-Za-z .'-]{1,98}[A-Za-z]$` | Udyam portal constraints |

---

## Reliability Features

- **Retry logic**: Each step retries up to 3× with 3-second delays
- **Resource blocking**: Images, fonts, stylesheets, and analytics blocked for speed
- **Stealth mode**: `navigator.webdriver` masked to avoid bot detection
- **Multi-selector fallback**: Each field tried against 4-6 different selectors
- **Graceful degradation**: If live scraping fails, known field definitions from official docs are used
- **Deduplication**: Cheerio + Puppeteer field merging with dedup by `id`/`name`

---

## Schema Format

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Aadhaar Verification & OTP",
  "step": 1,
  "generatedAt": "2026-07-03T...",
  "source": "https://udyamregistration.gov.in",
  "fieldCount": 3,
  "fields": [
    {
      "fieldKey": "aadhaarNumber",
      "label": "Aadhaar Number",
      "type": "string",
      "inputType": "text",
      "required": true,
      "pattern": "^[2-9]{1}[0-9]{11}$",
      "patternDescription": "Aadhaar number: 12 digits, first digit between 2-9",
      "minLength": 12,
      "maxLength": 12,
      "domId": "txtAadhaar",
      "domName": "txtAadhaar",
      "scrapedLive": true
    }
  ],
  "metadata": {
    "scrapedLive": 3,
    "fromFallback": 0,
    "regexSource": "UIDAI / CBDT / Udyam Official Documentation"
  }
}
```

---

## Dependencies

| Package | Version | Purpose |
|---|---|---|
| `puppeteer` | ^22.0.0 | Headless Chrome automation |
| `cheerio` | ^1.0.0 | Server-side HTML parsing (jQuery-like) |
| `nodemon` | ^3.0.0 | Dev auto-restart |
