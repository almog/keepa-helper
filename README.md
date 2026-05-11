# Keepa Batch Variation Tracker

Firefox WebExtension for creating one Keepa price alert across many Amazon product variations.

## How to Load

1. Open Firefox.
2. Go to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on**.
4. Select `manifest.json` from this directory.

## How to Use

1. Open an Amazon product page with variations.
2. Wait for the Keepa add-on graph to load.
3. Open the Keepa **Track** tab for one variation and fill the alert fields you want.
4. Click **Keepa Batch** in the bottom-right panel.
5. Select combinations in the matrix, such as `Color x Size`, or paste exact ASINs/URLs in the manual box.
6. Click **Send To Keepa**.

The extension injects a bridge into the existing Keepa frame and sends Keepa `track/addTracking` requests through the logged-in page session. It does not use the paid Keepa Data API.

## Notes

- Existing tracking is overwritten by default, matching the current v1 plan.
- The alert template currently uses the **Buy Box** price field from the Keepa Track tab as an absolute price target.
- Amazon variation markup is inconsistent. The extension prefers Amazon's Twister variation data and only falls back to DOM nodes inside actual variation controls. If the panel still misses a variation, paste the missing ASINs manually.
- This depends on Keepa's internal browser-app code. If Keepa changes that code, the extension should fail with an error instead of silently sending a partial batch.
