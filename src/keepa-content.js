"use strict";

const REQUEST_TYPE = "KEEPA_HELPER_PAGE_BATCH_REQUEST";
const RESPONSE_TYPE = "KEEPA_HELPER_PAGE_BATCH_RESPONSE";
const SOURCE = "keepa-batch-variation-tracker";

let bridgeInjected = false;
const pending = new Map();

function injectBridge() {
  if (bridgeInjected) {
    return;
  }
  bridgeInjected = true;

  const script = document.createElement("script");
  script.src = browser.runtime.getURL("src/keepa-page-bridge.js");
  script.async = false;
  script.onload = () => script.remove();
  (document.documentElement || document.head || document.body).appendChild(script);
}

function announceReady() {
  browser.runtime.sendMessage({ type: "KEEPA_HELPER_FRAME_READY" }).catch(() => {});
}

function postToPage(payload) {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const timeoutMs = payload && payload.timeoutMs ? payload.timeoutMs : 30000;

  injectBridge();

  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      pending.delete(id);
      resolve({
        ok: false,
        error: "Timed out waiting for the Keepa page bridge."
      });
    }, timeoutMs);

    pending.set(id, { resolve, timeout });

    window.postMessage(
      {
        source: SOURCE,
        type: REQUEST_TYPE,
        id,
        payload
      },
      "*"
    );
  });
}

window.addEventListener("message", (event) => {
  if (event.source !== window) {
    return;
  }

  const data = event.data || {};
  if (data.source !== SOURCE || data.type !== RESPONSE_TYPE || !data.id) {
    return;
  }

  const entry = pending.get(data.id);
  if (!entry) {
    return;
  }

  window.clearTimeout(entry.timeout);
  pending.delete(data.id);
  entry.resolve(data.result || { ok: false, error: "Empty Keepa bridge response." });
});

browser.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== "KEEPA_HELPER_RUN_BATCH") {
    return undefined;
  }

  return postToPage(message.payload);
});

injectBridge();
announceReady();
window.setInterval(announceReady, 5000);
