(function () {
  "use strict";

  const REQUEST_TYPE = "KEEPA_HELPER_PAGE_BATCH_REQUEST";
  const RESPONSE_TYPE = "KEEPA_HELPER_PAGE_BATCH_RESPONSE";
  const SOURCE = "keepa-batch-variation-tracker";
  const ASIN_RE = /^[A-Z0-9]{10}$/;

  if (window.__keepaBatchVariationTrackerBridge) {
    return;
  }
  window.__keepaBatchVariationTrackerBridge = true;

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function getKeepaTrackingComponent() {
    try {
      if (typeof TrackingComponent !== "undefined" && TrackingComponent) {
        return TrackingComponent;
      }
    } catch (_) {}
    return null;
  }

  function getKeepaNetwork() {
    try {
      if (typeof network !== "undefined" && network && typeof network.request === "function") {
        return network;
      }
    } catch (_) {}
    return null;
  }

  function getCsvTypeIndex(name, fallback) {
    try {
      if (typeof CsvType !== "undefined" && CsvType && CsvType[name]) {
        return Number(CsvType[name].index);
      }
    } catch (_) {}
    return fallback;
  }

  async function waitFor(predicate, timeoutMs, label) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const value = predicate();
      if (value) {
        return value;
      }
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}.`);
  }

  function dispatchInputEvents(element) {
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isInBatchContainer(form) {
    return !!form.closest("#tracklist");
  }

  function formIsVisibleEnough(form) {
    const box = form.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  }

  function findTemplateForm() {
    const forms = Array.from(document.querySelectorAll("form#trackingForm, #trackingForm"));
    const candidates = forms
      .filter((form) => form.tagName === "FORM")
      .filter((form) => !isInBatchContainer(form));

    return (
      candidates.find((form) => form.closest("#track") && formIsVisibleEnough(form)) ||
      candidates.find((form) => form.closest("#track")) ||
      candidates.find(formIsVisibleEnough) ||
      candidates[0] ||
      null
    );
  }

  function snapshotForm(form) {
    const entries = [];
    const elements = Array.from(form.elements || []).filter((element) => element.name);

    for (const element of elements) {
      const tag = element.tagName.toLowerCase();
      const type = (element.type || tag).toLowerCase();

      if (type === "radio" || type === "checkbox") {
        entries.push({
          name: element.name,
          tag,
          type,
          value: element.value,
          checked: element.checked
        });
      } else {
        entries.push({
          name: element.name,
          tag,
          type,
          value: element.value
        });
      }
    }

    return entries;
  }

  function hasPriceThreshold(snapshot) {
    return snapshot.some((entry) => {
      return /-threshold$/.test(entry.name) && String(entry.value || "").trim().length > 0;
    });
  }

  function setSingleValue(targets, entry) {
    for (const target of targets) {
      if (target.type === "radio") {
        target.checked = target.value === entry.value;
        if (target.checked) {
          dispatchInputEvents(target);
        }
      } else if (target.type === "checkbox") {
        target.checked = !!entry.checked;
        dispatchInputEvents(target);
      } else {
        target.value = entry.value;
        dispatchInputEvents(target);
      }
    }
  }

  function applyFormSnapshot(form, snapshot) {
    const entriesByName = new Map();
    for (const entry of snapshot) {
      if (!entriesByName.has(entry.name)) {
        entriesByName.set(entry.name, []);
      }
      entriesByName.get(entry.name).push(entry);
    }

    for (const [name, entries] of entriesByName.entries()) {
      const targets = Array.from(form.elements || []).filter((element) => element.name === name);
      if (!targets.length) {
        continue;
      }

      const first = entries[0];
      if (first.type === "radio") {
        const selected = entries.find((entry) => entry.checked) || first;
        setSingleValue(targets, selected);
        continue;
      }

      if (first.type === "checkbox" && targets.length > 1) {
        for (const target of targets) {
          target.checked = entries.some((entry) => entry.checked && entry.value === target.value);
          dispatchInputEvents(target);
        }
        continue;
      }

      setSingleValue(targets, first);
    }

    const overwriteExisting = form.elements["tracking-overwrite-existing"];
    if (overwriteExisting) {
      overwriteExisting.checked = true;
      dispatchInputEvents(overwriteExisting);
    }
  }

  function findBatchForm() {
    return (
      document.querySelector("#tracklist form#trackingForm") ||
      document.querySelector("#tracklist #trackingForm") ||
      Array.from(document.querySelectorAll("form#trackingForm")).find(isInBatchContainer) ||
      null
    );
  }

  function findSubmitButton(form) {
    return (
      form.querySelector("#submitTracking") ||
      document.querySelector("#tracklist #submitTracking") ||
      document.querySelector("#submitTracking")
    );
  }

  function normalizeAsins(asinList) {
    const seen = new Set();
    const out = [];
    for (const raw of asinList || []) {
      const asin = String(raw || "").trim().toUpperCase();
      if (!ASIN_RE.test(asin) || seen.has(asin)) {
        continue;
      }
      seen.add(asin);
      out.push(asin);
    }
    return out;
  }

  function getFormElementValue(form, name, fallback) {
    const control = form.elements[name];
    if (!control) {
      return fallback;
    }

    if (control instanceof RadioNodeList) {
      return control.value || fallback;
    }

    return control.value || fallback;
  }

  function getCheckboxValue(form, name) {
    const control = form.elements[name];
    if (!control) {
      return false;
    }

    if (control instanceof RadioNodeList) {
      return Array.from(control).some((item) => item.checked);
    }

    return !!control.checked;
  }

  function normalizeKeepaCurrencyValue(value) {
    let text = String(value || "").trim();
    text = text.replace(/[^\d.,-]/g, "");

    if (text.includes(".") && text.includes(",")) {
      text = text.replace(/,/g, "");
    } else if (text.includes(",") && !text.includes(".")) {
      text = text.replace(",", ".");
    }

    text = text.replace(/(\d)\.(\d\d)/g, "$1$2");
    text = text.replace(/(\d)\.(\d)/g, "$1$2");
    text = text.replace(/(\d),(\d)/g, "$1$2");
    text = text.replace(/^0+(?=\d)/, "");
    return text;
  }

  function getBuyBoxTemplate(form, domainId) {
    const buyBoxCsvType = getCsvTypeIndex("BUY_BOX_SHIPPING", 18);
    const thresholdPattern = /^csvtype-(\d+)-(\d+)-threshold$/;
    const thresholdInputs = Array.from(form.elements || []).filter((element) => {
      if (!element.name) {
        return false;
      }
      const match = element.name.match(thresholdPattern);
      return match && Number(match[2]) === buyBoxCsvType && String(element.value || "").trim();
    });

    const input =
      thresholdInputs.find((element) => Number(element.name.match(thresholdPattern)[1]) === domainId) ||
      thresholdInputs[0];

    if (!input) {
      throw new Error("Fill the Buy Box price field in the Keepa Track tab before sending the batch.");
    }

    const match = input.name.match(thresholdPattern);
    const thresholdDomain = Number(match[1]) || domainId;
    const thresholdValue = normalizeKeepaCurrencyValue(input.value);

    if (!thresholdValue || !/^-?\d+$/.test(thresholdValue)) {
      throw new Error("The Buy Box price field does not contain a valid price.");
    }

    const ttl = Number(getFormElementValue(form, "tracking-ttl", "8760")) || 8760;
    const memo = String(getFormElementValue(form, "metadata-memo", "") || "").slice(0, 100);
    const rawTags = String(getFormElementValue(form, "metadata-tags", "") || "")
      .replace(/\s\s+/g, " ")
      .trim();
    const tags = rawTags ? Array.from(new Set(rawTags.split(" "))) : [];

    const isDropValue = getFormElementValue(
      form,
      `csvtype-${thresholdDomain}-${buyBoxCsvType}-isdrop`,
      "1"
    );

    const notifyIf = [];
    if (getCheckboxValue(form, `csvtype-${thresholdDomain}-${buyBoxCsvType}-backinstock`)) {
      notifyIf.push({ domain: thresholdDomain, csvType: buyBoxCsvType, notifyIfType: 1 });
    }
    if (getCheckboxValue(form, `csvtype-${thresholdDomain}-${buyBoxCsvType}-oos`)) {
      notifyIf.push({ domain: thresholdDomain, csvType: buyBoxCsvType, notifyIfType: 0 });
    }

    return {
      desiredPrices: [
        {
          domain: thresholdDomain,
          csvType: buyBoxCsvType,
          isDrop: String(isDropValue) !== "0",
          thresholdValue
        }
      ],
      lightningDealsAlerts: false,
      mainDomainId: domainId,
      metaData: JSON.stringify({ memo, tags }),
      notifyIf: notifyIf.length ? notifyIf : null,
      ttl,
      minChangeBetweenNotifications: null,
      overwriteExistingTrackings: true,
      removeTrackingWhenDeleted: false,
      removeTrackingWhenPurchased: false,
      skipIfNotInStock: true,
      desiredPricesInMainCurrency: true,
      expireNotify: true,
      individualNotificationInterval: -1,
      isOneTimeImport: true,
      notificationType: []
    };
  }

  function keepaRequest(request) {
    const keepaNetwork = getKeepaNetwork();
    if (!keepaNetwork) {
      return Promise.reject(new Error("Keepa network API is not available yet."));
    }

    return new Promise((resolve, reject) => {
      try {
        keepaNetwork
          .request(request)
          .done((response) => resolve(response))
          .fail((error) => reject(error));
      } catch (error) {
        reject(error);
      }
    });
  }

  async function addTrackingForAsin(asin, template) {
    const trackingRequest = Object.assign({}, template, { asin });
    const response = await keepaRequest({
      path: "track",
      type: "addTracking",
      trackingRequest
    });

    if (response && response.error) {
      const details = response.error.details ? ` ${response.error.details}` : "";
      const type = response.error.type || "unknown";
      throw new Error(`${asin}: Keepa tracking error ${type}.${details}`);
    }

    return response;
  }

  async function runBatch(payload) {
    const domainId = Number(payload && payload.domainId);
    const asinList = normalizeAsins(payload && payload.asinList);

    if (!Number.isInteger(domainId) || domainId <= 0) {
      throw new Error("Invalid Keepa domain id.");
    }
    if (!asinList.length) {
      throw new Error("No valid ASINs were selected.");
    }

    await waitFor(getKeepaNetwork, 15000, "Keepa network code");

    const templateForm = findTemplateForm();
    if (!templateForm) {
      throw new Error("Open the Keepa Track tab for one variation and fill the alert fields first.");
    }

    const snapshot = snapshotForm(templateForm);
    if (!hasPriceThreshold(snapshot)) {
      throw new Error("The Keepa Track form does not contain any filled price threshold fields.");
    }

    const template = getBuyBoxTemplate(templateForm, domainId);
    const failures = [];
    let successCount = 0;

    for (const asin of asinList) {
      try {
        await addTrackingForAsin(asin, template);
        successCount += 1;
      } catch (error) {
        failures.push(error && error.message ? error.message : String(error));
      }
      await sleep(150);
    }

    if (failures.length) {
      throw new Error(
        `Keepa accepted ${successCount}/${asinList.length} ASINs. First error: ${failures[0]}`
      );
    }

    return {
      ok: true,
      count: successCount,
      message: `Submitted ${successCount} ASINs to Keepa with a Buy Box price alert.`
    };
  }

  function respond(id, result) {
    window.postMessage(
      {
        source: SOURCE,
        type: RESPONSE_TYPE,
        id,
        result
      },
      "*"
    );
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) {
      return;
    }

    const data = event.data || {};
    if (data.source !== SOURCE || data.type !== REQUEST_TYPE || !data.id) {
      return;
    }

    try {
      respond(data.id, await runBatch(data.payload || {}));
    } catch (error) {
      respond(data.id, {
        ok: false,
        error: error && error.message ? error.message : String(error)
      });
    }
  });
})();
