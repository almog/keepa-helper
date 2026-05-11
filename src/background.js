"use strict";

const keepaFramesByTab = new Map();

function rememberKeepaFrame(sender) {
  if (!sender || !sender.tab || typeof sender.tab.id !== "number") {
    return;
  }

  const tabId = sender.tab.id;
  const frame = {
    frameId: typeof sender.frameId === "number" ? sender.frameId : 0,
    url: sender.url || "",
    seenAt: Date.now()
  };
  const frames = keepaFramesByTab.get(tabId) || [];
  const withoutCurrent = frames.filter((item) => item.frameId !== frame.frameId);
  withoutCurrent.push(frame);
  keepaFramesByTab.set(tabId, withoutCurrent.slice(-10));
}

function getBestKeepaFrame(tabId) {
  const frames = (keepaFramesByTab.get(tabId) || [])
    .filter((frame) => Date.now() - frame.seenAt < 10 * 60 * 1000)
    .sort((a, b) => {
      const iframeA = /iframe|keepabox|addon/i.test(a.url) ? 1 : 0;
      const iframeB = /iframe|keepabox|addon/i.test(b.url) ? 1 : 0;
      if (iframeA !== iframeB) {
        return iframeB - iframeA;
      }
      return b.seenAt - a.seenAt;
    });

  return frames[0] || null;
}

async function sendToKeepaFrame(sender, payload) {
  if (!sender || !sender.tab || typeof sender.tab.id !== "number") {
    throw new Error("Amazon page tab could not be identified.");
  }

  const tabId = sender.tab.id;
  const frame = getBestKeepaFrame(tabId);
  if (!frame) {
    throw new Error(
      "No Keepa frame was found on this tab. Make sure the Keepa add-on graph is loaded, then try again."
    );
  }

  try {
    return await browser.tabs.sendMessage(
      tabId,
      {
        type: "KEEPA_HELPER_RUN_BATCH",
        payload
      },
      {
        frameId: frame.frameId
      }
    );
  } catch (error) {
    throw new Error(
      `Could not reach the Keepa frame. Reload the Amazon page and wait for Keepa to load. ${error.message || error}`
    );
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message.type !== "string") {
    return undefined;
  }

  if (message.type === "KEEPA_HELPER_FRAME_READY") {
    rememberKeepaFrame(sender);
    return Promise.resolve({ ok: true });
  }

  if (message.type === "KEEPA_HELPER_BATCH_FROM_AMAZON") {
    return sendToKeepaFrame(sender, message.payload)
      .then((result) => result)
      .catch((error) => ({
        ok: false,
        error: error.message || String(error)
      }));
  }

  return undefined;
});

browser.tabs.onRemoved.addListener((tabId) => {
  keepaFramesByTab.delete(tabId);
});

browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    keepaFramesByTab.delete(tabId);
  }
});
