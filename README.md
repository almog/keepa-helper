# Keepa Batch Variation Tracker

Firefox WebExtension for creating Keepa tracking alerts across many Amazon
product variations without clicking through every color and size manually.

The extension is designed for the free Keepa browser workflow. It does not use
the paid Keepa Data API. Instead, it works with the Keepa frame already loaded
on an Amazon product page and sends tracking requests through that logged-in
browser session.

## What It Does

- Discovers Amazon variation ASINs from the active product page.
- Shows variations as a `Color x Size` matrix when those dimensions are present.
- Lets you select individual cells, whole colors, whole sizes, or all matching
  variations.
- Uses Keepa as the source of truth for the alert template, then applies that
  template to all selected ASINs from the batch panel.
- Uses the Keepa **Buy Box** target price field as the absolute alert price.

## Requirements

- Firefox.
- The Keepa browser extension installed and signed in.
- An Amazon product page with Keepa loaded on the page.

This project currently targets Amazon US (`amazon.com`) and Keepa pages loaded
from `keepa.com`.

## Load The Extension

1. Open Firefox.
2. Go to `about:debugging#/runtime/this-firefox`.
3. Click `Load Temporary Add-on`.
4. Select `manifest.json` from this directory.

Firefox removes temporary add-ons when the browser restarts, so reload it from
this screen when needed.

## Use It

1. Open an Amazon product page with variations.
2. Wait for the Keepa panel or graph to load.
3. Use the Keepa add-on first: open the Keepa `Track` tab for one variation.
4. Set the alert fields you want Keepa to apply, especially the Buy Box price.
5. Use the batch add-on second: click `Keepa Batch` in the bottom-right panel.
6. Select variations in the matrix or paste exact ASINs/URLs into `Manual ASINs`.
7. Click `Send To Keepa`.

The batch add-on does not define the alert itself. It reads the current Keepa
Track-tab settings and submits the selected ASINs to Keepa one by one using
that template.

## Project Layout

- `manifest.json`: Firefox WebExtension manifest.
- `src/amazon-content.js`: Amazon product-page parser and batch-selection UI.
- `src/amazon-panel.css`: Styles for the Amazon overlay panel.
- `src/background.js`: Message routing between Amazon and Keepa frames.
- `src/keepa-content.js`: Keepa content-script bridge injector.
- `src/keepa-page-bridge.js`: Page-context Keepa request bridge.

## Development Checks

Run syntax checks with:

```bash
node --check src/amazon-content.js
node --check src/background.js
node --check src/keepa-content.js
node --check src/keepa-page-bridge.js
```

After changes, reload the temporary add-on in Firefox, refresh the Amazon page,
and click `Rescan` in the extension panel.

## Limitations

- The extension depends on Amazon variation markup, which changes across product
  categories and pages.
- The extension depends on Keepa internal browser-app behavior, not a public API.
- Existing tracking entries are overwritten by the current batch request.
- Some color images may be missing if Amazon has not loaded those swatches into
  the active page.
- If a variation is not discovered automatically, paste its ASIN or Amazon URL
  into the manual box before sending.

## Safety Notes

Batch tracking is easier to misuse than the normal Keepa UI. Start with a small
selection when testing a new product page, confirm the results in Keepa, then
send larger batches.
