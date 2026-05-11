"use strict";

const KH_ROOT_ID = "kh-panel-root";
const ASIN_RE = /^[A-Z0-9]{10}$/;
const ASIN_GLOBAL_RE = /\b[A-Z0-9]{10}\b/g;

const DOMAIN_IDS = [
  ["com.mx", 11],
  ["com.br", 12],
  ["com.au", 13],
  ["co.uk", 2],
  ["co.jp", 5],
  ["com", 1],
  ["de", 3],
  ["fr", 4],
  ["ca", 6],
  ["cn", 7],
  ["it", 8],
  ["es", 9],
  ["in", 10],
  ["nl", 14]
];

const KNOWN_LABELS = {
  color_name: "Color",
  colour_name: "Color",
  size_name: "Size",
  width_name: "Width",
  style_name: "Style",
  pattern_name: "Pattern",
  configuration: "Configuration",
  item_package_quantity: "Quantity",
  flavor_name: "Flavor",
  scent_name: "Scent"
};

const state = {
  open: false,
  variations: [],
  dimensions: [],
  optionSelections: {},
  selected: new Set(),
  status: "",
  statusKind: "info",
  sending: false
};

function normalizeAsin(value) {
  const match = String(value || "").toUpperCase().match(ASIN_GLOBAL_RE);
  return match ? match[0] : "";
}

function getCurrentAsin() {
  const hidden = document.querySelector("#ASIN, input[name='ASIN']");
  const fromHidden = hidden && normalizeAsin(hidden.value);
  if (fromHidden) {
    return fromHidden;
  }

  const canonical = document.querySelector("link[rel='canonical']");
  const fromCanonical = canonical && normalizeAsin(canonical.href);
  if (fromCanonical) {
    return fromCanonical;
  }

  return normalizeAsin(location.pathname);
}

function getDomainId() {
  const host = location.hostname.replace(/^www\./, "").replace(/^smile\./, "");
  const amazonSuffix = host.replace(/^amazon\./, "");
  const found = DOMAIN_IDS.find(([suffix]) => amazonSuffix === suffix);
  return found ? found[1] : 1;
}

function humanizeKey(key) {
  const normalized = String(key || "").trim();
  if (!normalized) {
    return "Option";
  }
  if (KNOWN_LABELS[normalized]) {
    return KNOWN_LABELS[normalized];
  }
  return normalized
    .replace(/^variation_/, "")
    .replace(/_name$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function labelForKey(key, labels) {
  const raw = labels && (labels[key] || labels[humanizeKey(key)] || labels[String(key)]);
  return raw ? String(raw).trim() : humanizeKey(key);
}

function valueToText(value) {
  if (value == null) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).trim();
  }
  if (typeof value === "object") {
    const candidate =
      value.displayValue ||
      value.displayName ||
      value.label ||
      value.name ||
      value.value ||
      value.dimValueDisplayData ||
      value.variantDisplayLabel;
    return candidate == null ? "" : String(candidate).trim();
  }
  return "";
}

function addRecord(records, asin, attributes, source, meta = {}) {
  const normalized = normalizeAsin(asin);
  if (!normalized) {
    return;
  }

  const cleanAttributes = {};
  for (const [key, value] of Object.entries(attributes || {})) {
    const text = valueToText(value);
    if (text) {
      cleanAttributes[humanizeKey(key)] = text;
    }
  }

  records.push({
    asin: normalized,
    attributes: cleanAttributes,
    source,
    imageUrl: meta.imageUrl || "",
    imageDimension: meta.imageDimension ? humanizeKey(meta.imageDimension) : "",
    price: meta.price || "",
    availability: meta.availability || "",
    isCurrent: !!meta.isCurrent
  });
}

function mergeRecords(records) {
  const byAsin = new Map();
  for (const record of records) {
    if (!record || !ASIN_RE.test(record.asin)) {
      continue;
    }

    const existing = byAsin.get(record.asin) || {
      asin: record.asin,
      attributes: {},
      sources: [],
      imageUrl: "",
      mediaByDimension: {},
      price: "",
      availability: "",
      isCurrent: false
    };

    Object.assign(existing.attributes, record.attributes || {});
    existing.imageUrl = existing.imageUrl || record.imageUrl || "";
    if (record.imageUrl && record.imageDimension) {
      existing.mediaByDimension[record.imageDimension] =
        existing.mediaByDimension[record.imageDimension] || record.imageUrl;
    }
    existing.price = existing.price || record.price || "";
    existing.availability = existing.availability || record.availability || "";
    existing.isCurrent = existing.isCurrent || !!record.isCurrent;
    if (record.source && !existing.sources.includes(record.source)) {
      existing.sources.push(record.source);
    }
    byAsin.set(record.asin, existing);
  }

  return Array.from(byAsin.values()).sort((a, b) => {
    const attrA = Object.values(a.attributes).join(" ");
    const attrB = Object.values(b.attributes).join(" ");
    return attrA.localeCompare(attrB) || a.asin.localeCompare(b.asin);
  });
}

function extractBalancedValue(text, startIndex) {
  const opener = text[startIndex];
  const closer = opener === "{" ? "}" : opener === "[" ? "]" : "";
  if (!closer) {
    return null;
  }

  let depth = 0;
  let quote = "";
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = "";
      }
      continue;
    }

    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }

    if (char === opener) {
      depth += 1;
    } else if (char === closer) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

function extractBalancedObject(text, startIndex) {
  return extractBalancedValue(text, startIndex);
}

function safeJsonParse(raw) {
  if (!raw || raw.length > 5_000_000) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractAssignedJsonValue(text, key) {
  const patterns = [
    new RegExp(`["']${escapeRegExp(key)}["']\\s*:`),
    new RegExp(`\\b${escapeRegExp(key)}\\b\\s*:`)
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) {
      continue;
    }

    let index = match.index + match[0].length;
    while (index < text.length && /\s/.test(text[index])) {
      index += 1;
    }

    if (text[index] === "{" || text[index] === "[") {
      return safeJsonParse(extractBalancedValue(text, index));
    }

    const stringMatch = text.slice(index).match(/^"((?:\\.|[^"\\])*)"|^'((?:\\.|[^'\\])*)'/);
    if (stringMatch) {
      return (stringMatch[1] || stringMatch[2] || "").replace(/\\\//g, "/");
    }
  }

  return null;
}

function parseTargetedTwisterData(text) {
  if (!/dimensionValuesDisplayData|dimensionToAsinMap|variationValues/.test(text)) {
    return null;
  }

  const data = {};
  for (const key of [
    "dimensions",
    "dimensionValuesDisplayData",
    "dimensionToAsinMap",
    "variationValues",
    "variationDisplayLabels",
    "selectedVariationValues",
    "currentAsin",
    "landingAsin",
    "parentAsin"
  ]) {
    const value = extractAssignedJsonValue(text, key);
    if (value != null) {
      data[key] = value;
    }
  }

  return data.dimensionValuesDisplayData || data.dimensionToAsinMap ? data : null;
}

function hasVariationShape(node) {
  return !!(
    node &&
    typeof node === "object" &&
    (node.dimensionValuesDisplayData ||
      node.asinVariationValues ||
      node.asin_variation_values ||
      node.asinToDimensionIndexMap ||
      node.dimensionToAsinMap)
  );
}

function objectMapHasAsin(map, asin) {
  return !!(map && typeof map === "object" && Object.prototype.hasOwnProperty.call(map, asin));
}

function dimensionMapHasAsin(map, asin) {
  if (!map || typeof map !== "object") {
    return false;
  }

  for (const value of Object.values(map)) {
    const asins = Array.isArray(value) ? value : [value];
    if (asins.some((item) => normalizeAsin(item) === asin)) {
      return true;
    }
  }

  return false;
}

function variationObjectContainsAsin(node, asin) {
  if (!node || typeof node !== "object" || !asin) {
    return false;
  }

  return (
    normalizeAsin(node.currentAsin) === asin ||
    normalizeAsin(node.landingAsin) === asin ||
    normalizeAsin(node.parentAsin) === asin ||
    objectMapHasAsin(node.dimensionValuesDisplayData, asin) ||
    objectMapHasAsin(node.asinVariationValues, asin) ||
    objectMapHasAsin(node.asin_variation_values, asin) ||
    objectMapHasAsin(node.asinToDimensionIndexMap, asin) ||
    dimensionMapHasAsin(node.dimensionToAsinMap, asin)
  );
}

function variationObjectMatchesCurrentProduct(node) {
  const currentAsin = getCurrentAsin();
  if (!currentAsin || !hasVariationShape(node)) {
    return hasVariationShape(node);
  }

  return variationObjectContainsAsin(node, currentAsin);
}

function parseScriptObjects() {
  const objects = [];
  const scripts = Array.from(document.scripts || []);
  const variationKey = /asinVariationValues|asinToDimensionIndexMap|dimensionToAsinMap|dimensionValuesDisplayData/i;
  const currentAsin = getCurrentAsin();

  function addObject(candidate) {
    if (candidate && typeof candidate === "object" && variationObjectMatchesCurrentProduct(candidate)) {
      objects.push(candidate);
    }
  }

  for (const script of scripts) {
    const text = script.textContent || "";
    if (!text || !variationKey.test(text)) {
      continue;
    }

    const scriptType = (script.type || "").toLowerCase();
    const stateKey = script.getAttribute("data-a-state") || "";
    const isTwisterInit = text.includes("twister-js-init-dpx-data");
    const isTwisterState = /twister/i.test(stateKey);
    const mentionsCurrentAsin = currentAsin && text.includes(currentAsin);

    if (!isTwisterInit && !isTwisterState && !mentionsCurrentAsin) {
      continue;
    }

    const twisterIndex = text.indexOf("twister-js-init-dpx-data");
    const twisterText = twisterIndex >= 0 ? text.slice(twisterIndex) : text;
    addObject(parseTargetedTwisterData(twisterText));

    if (
      isTwisterState ||
      scriptType === "a-state" ||
      (scriptType.includes("json") && (isTwisterInit || isTwisterState || mentionsCurrentAsin))
    ) {
      const parsed = safeJsonParse(text.trim());
      if (parsed) {
        addObject(parsed);
        continue;
      }
    }

    if (twisterIndex >= 0) {
      const returnIndex = text.indexOf("return", twisterIndex);
      const objectIndex = returnIndex >= 0 ? text.indexOf("{", returnIndex) : -1;
      const raw = objectIndex >= 0 ? extractBalancedObject(text, objectIndex) : null;
      const parsed = safeJsonParse(raw);
      addObject(parsed);
    }
  }

  return objects;
}

function getValuesForDimension(node, dimensionKey) {
  const source =
    (node.variationValues && node.variationValues[dimensionKey]) ||
    (node.dimensionValuesData && node.dimensionValuesData[dimensionKey]) ||
    (node.dimensionValuesDisplayData && node.dimensionValuesDisplayData[dimensionKey]) ||
    [];

  if (Array.isArray(source)) {
    return source.map(valueToText);
  }

  if (source && typeof source === "object") {
    return Object.keys(source)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => valueToText(source[key]));
  }

  return [];
}

function parseIndexList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => Number(item));
  }
  return String(value || "")
    .split(/[,_|/-]+/)
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item));
}

function recordsFromVariationObject(node) {
  const records = [];
  const labels =
    node.variationDisplayLabels ||
    node.dimensionDisplayLabels ||
    node.dimensionsDisplay ||
    node.dimensionLabels ||
    {};

  const valuesSource = node.variationValues || node.dimensionValuesData || {};
  const dimensions = Array.isArray(node.dimensions)
    ? node.dimensions
    : Object.keys(valuesSource);

  if (
    node.dimensionValuesDisplayData &&
    typeof node.dimensionValuesDisplayData === "object" &&
    dimensions.length
  ) {
    for (const [asin, values] of Object.entries(node.dimensionValuesDisplayData)) {
      if (!Array.isArray(values)) {
        continue;
      }
      const attributes = {};
      dimensions.forEach((dimension, index) => {
        const value = values[index];
        if (valueToText(value)) {
          attributes[labelForKey(dimension, labels)] = valueToText(value);
        }
      });
      addRecord(records, asin, attributes, "amazon-display-data");
    }
  }

  const asinVariationValues = node.asinVariationValues || node.asin_variation_values;
  if (asinVariationValues && typeof asinVariationValues === "object") {
    for (const [asin, attrs] of Object.entries(asinVariationValues)) {
      const attributes = {};
      if (attrs && typeof attrs === "object") {
        for (const [key, value] of Object.entries(attrs)) {
          attributes[labelForKey(key, labels)] = valueToText(value);
        }
      }
      addRecord(records, asin, attributes, "amazon-twister");
    }
  }

  if (node.asinToDimensionIndexMap && dimensions.length) {
    for (const [asin, indexesRaw] of Object.entries(node.asinToDimensionIndexMap)) {
      const indexes = parseIndexList(indexesRaw);
      const attributes = {};
      dimensions.forEach((dimension, index) => {
        const values = getValuesForDimension(node, dimension);
        const value = values[indexes[index]];
        if (value) {
          attributes[labelForKey(dimension, labels)] = value;
        }
      });
      addRecord(records, asin, attributes, "amazon-index-map");
    }
  }

  if (node.dimensionToAsinMap && dimensions.length) {
    for (const [dimensionKey, asinValue] of Object.entries(node.dimensionToAsinMap)) {
      const asins = Array.isArray(asinValue) ? asinValue : [asinValue];
      const indexes = parseIndexList(dimensionKey);
      const attributes = {};
      dimensions.forEach((dimension, index) => {
        const values = getValuesForDimension(node, dimension);
        const value = values[indexes[index]];
        if (value) {
          attributes[labelForKey(dimension, labels)] = value;
        }
      });
      for (const asin of asins) {
        addRecord(records, asin, attributes, "amazon-dimension-map");
      }
    }
  }

  return records;
}

function visitObjects(root, callback) {
  const seen = new WeakSet();
  const stack = [{ value: root, depth: 0 }];
  let visited = 0;

  while (stack.length && visited < 5000) {
    const { value, depth } = stack.pop();
    if (!value || typeof value !== "object" || seen.has(value) || depth > 8) {
      continue;
    }
    seen.add(value);
    visited += 1;
    callback(value);

    for (const child of Object.values(value)) {
      if (child && typeof child === "object") {
        stack.push({ value: child, depth: depth + 1 });
      }
    }
  }
}

function collectTwisterRecords() {
  const records = [];
  for (const object of parseScriptObjects()) {
    visitObjects(object, (node) => {
      if (variationObjectMatchesCurrentProduct(node)) {
        records.push(...recordsFromVariationObject(node));
      }
    });
  }
  return records;
}

function getDomVariationLabel(element) {
  const variationRoot = element.closest("[id^='variation_']");
  if (variationRoot && variationRoot.id) {
    return humanizeKey(variationRoot.id.replace(/^variation_/, ""));
  }
  const label =
    element.getAttribute("aria-label") ||
    element.getAttribute("title") ||
    element.textContent ||
    "";
  return label.trim() ? "Option" : "";
}

function getDomVariationValue(element) {
  const imageAlt = element.querySelector("img[alt]")?.getAttribute("alt");
  const selectedText = element.querySelector(".selection")?.textContent;
  const optionContent = element.getAttribute("data-a-html-content");
  const optionText = optionContent ? htmlToText(optionContent) : "";
  const text =
    optionText ||
    element.getAttribute("aria-label") ||
    element.getAttribute("title") ||
    imageAlt ||
    selectedText ||
    element.textContent ||
    "";
  return text.replace(/\s+/g, " ").trim();
}

function htmlToText(value) {
  if (!value || !/<[a-z][\s\S]*>/i.test(value)) {
    return String(value || "");
  }

  const template = document.createElement("template");
  template.innerHTML = String(value);
  return (template.content.textContent || "").replace(/\s+/g, " ").trim();
}

function getVariationRoots() {
  return Array.from(document.querySelectorAll("[id^='variation_']")).filter((root) => {
    return root.querySelector(
      "[data-defaultasin], [data-dp-url], select option, li[id], button, img[alt]"
    );
  });
}

function getImageUrl(element) {
  const image = element.querySelector("img") || (element.matches("img") ? element : null);
  if (!image) {
    return "";
  }
  return (
    image.getAttribute("data-old-hires") ||
    image.getAttribute("data-a-hires") ||
    image.currentSrc ||
    image.src ||
    ""
  );
}

function getPriceText(element) {
  const text = (element.textContent || "").replace(/\s+/g, " ").trim();
  const priceMatch = text.match(/(?:\$|£|€|¥|₹)\s?\d+(?:[.,]\d{1,2})?/);
  return priceMatch ? priceMatch[0].replace(/\s+/g, "") : "";
}

function getMainImageUrl() {
  const image =
    document.querySelector("#landingImage") ||
    document.querySelector("#imgTagWrapperId img") ||
    document.querySelector("#main-image-container img");
  if (!image) {
    return "";
  }

  const dynamicImages = image.getAttribute("data-a-dynamic-image");
  if (dynamicImages) {
    const parsed = safeJsonParse(dynamicImages);
    if (parsed && typeof parsed === "object") {
      const first = Object.keys(parsed)[0];
      if (first) {
        return first;
      }
    }
  }

  return (
    image.getAttribute("data-old-hires") ||
    image.getAttribute("data-a-hires") ||
    image.currentSrc ||
    image.src ||
    ""
  );
}

function getMainPriceText() {
  const containers = [
    "#corePriceDisplay_desktop_feature_div",
    "#corePrice_feature_div",
    "#price",
    "#tp_price_block_total_price_ww"
  ];

  for (const selector of containers) {
    const container = document.querySelector(selector);
    if (!container) {
      continue;
    }
    const offscreen = container.querySelector(".a-price .a-offscreen, .a-offscreen");
    const text = offscreen ? offscreen.textContent : container.textContent;
    const priceMatch = String(text || "").match(/(?:\$|£|€|¥|₹)\s?\d+(?:[.,]\d{1,2})?/);
    if (priceMatch) {
      return priceMatch[0].replace(/\s+/g, "");
    }
  }

  return "";
}

function collectCurrentSelectionRecords() {
  const records = [];
  const asin = getCurrentAsin();
  if (!asin) {
    return records;
  }

  const attributes = {};
  for (const root of getVariationRoots()) {
    const dimension = humanizeKey(root.id.replace(/^variation_/, ""));
    const selected = root.querySelector(".selection");
    const selectedText = selected ? selected.textContent.replace(/\s+/g, " ").trim() : "";
    if (dimension && selectedText) {
      attributes[dimension] = selectedText;
    }
  }

  addRecord(records, asin, attributes, "current-page", {
    imageUrl: getMainImageUrl(),
    imageDimension: Object.keys(attributes).find(isVisualDimension) || "",
    price: getMainPriceText(),
    isCurrent: true
  });
  return records;
}

function collectDomRecords() {
  const records = [];
  for (const root of getVariationRoots()) {
    const label = humanizeKey(root.id.replace(/^variation_/, ""));
    const elements = Array.from(
      root.querySelectorAll(
        "[data-defaultasin], [data-asin], [data-csa-c-item-id], [data-dp-url], option, a[href*='/dp/'], a[href*='/gp/product/']"
      )
    );

    for (const element of elements) {
      const asin =
        normalizeAsin(element.getAttribute("data-defaultasin")) ||
        normalizeAsin(element.getAttribute("data-asin")) ||
        normalizeAsin(element.getAttribute("data-csa-c-item-id")) ||
        normalizeAsin(element.getAttribute("data-dp-url")) ||
        normalizeAsin(element.value) ||
        normalizeAsin(element.href);
      if (!asin) {
        continue;
      }

      const value = getDomVariationValue(element);
      const attributes = label && value ? { [label]: value } : {};
      addRecord(records, asin, attributes, "amazon-variation-dom", {
        imageUrl: getImageUrl(element),
        imageDimension: label,
        price: getPriceText(element),
        isCurrent:
          element.getAttribute("aria-checked") === "true" ||
          element.selected ||
          /\bselected\b/.test(element.className || "")
      });
    }
  }

  return records;
}

function enrichVariationMedia(variations) {
  const visualDimensions = getDimensions(variations).filter(isVisualDimension);
  const imageByVisualAttribute = new Map();

  for (const variation of variations) {
    if (!variation.imageUrl || !visualDimensions.length) {
      continue;
    }

    for (const dimension of visualDimensions) {
      const value = variation.attributes[dimension];
      const dimensionImage = variation.mediaByDimension && variation.mediaByDimension[dimension];
      if (!value || !dimensionImage) {
        continue;
      }
      const key = `${dimension}\u0000${value}`;
      if (!imageByVisualAttribute.has(key)) {
        imageByVisualAttribute.set(key, dimensionImage);
      }
    }
  }

  for (const variation of variations) {
    for (const dimension of visualDimensions) {
      const value = variation.attributes[dimension];
      if (!value) {
        continue;
      }
      const imageUrl = imageByVisualAttribute.get(`${dimension}\u0000${value}`);
      if (!imageUrl) {
        continue;
      }
      variation.imageUrl = variation.imageUrl || imageUrl;
      variation.mediaByDimension = variation.mediaByDimension || {};
      variation.mediaByDimension[dimension] = variation.mediaByDimension[dimension] || imageUrl;
    }
  }

  return variations;
}

function discoverVariations() {
  const twisterRecords = collectTwisterRecords();
  const domRecords = collectDomRecords();
  const currentRecords = collectCurrentSelectionRecords();
  let records;

  if (twisterRecords.length) {
    const twisterAsins = new Set(twisterRecords.map((record) => record.asin));
    const currentAsin = getCurrentAsin();
    records = [
      ...twisterRecords,
      ...domRecords.filter((record) => twisterAsins.has(record.asin)),
      ...currentRecords.filter((record) => twisterAsins.has(record.asin) || record.asin === currentAsin)
    ];
  } else {
    records = [...domRecords, ...currentRecords];
  }

  const merged = enrichVariationMedia(mergeRecords(records));
  const withAttributes = merged.filter((variation) => Object.keys(variation.attributes).length > 0);
  return withAttributes.length >= 2 ? withAttributes : merged;
}

function getDimensions(variations) {
  const dimensions = [];
  for (const variation of variations) {
    for (const key of Object.keys(variation.attributes || {})) {
      if (!dimensions.includes(key)) {
        dimensions.push(key);
      }
    }
  }
  return dimensions.sort((a, b) => a.localeCompare(b));
}

function variationMatchesFilters(variation) {
  for (const dimension of state.dimensions) {
    const selectedValues = state.optionSelections[dimension];
    if (!selectedValues || selectedValues.size === 0) {
      continue;
    }

    const value = variation.attributes[dimension] || "";
    if (!selectedValues.has(value)) {
      return false;
    }
  }
  return true;
}

function getFilteredVariations() {
  return state.variations.filter(variationMatchesFilters);
}

function parseManualAsins() {
  const textarea = document.querySelector("#kh-manual-asins");
  const text = textarea ? textarea.value : "";
  return Array.from(new Set((text.match(ASIN_GLOBAL_RE) || []).map((asin) => asin.toUpperCase())));
}

function getSelectedAsins() {
  const asins = new Set(parseManualAsins());
  for (const variation of state.variations) {
    if (state.selected.has(variation.asin)) {
      asins.add(variation.asin);
    }
  }
  return Array.from(asins);
}

function setStatus(message, kind = "info") {
  state.status = message;
  state.statusKind = kind;
  const status = document.querySelector("#kh-status");
  if (status) {
    status.textContent = message;
    status.className = `kh-status kh-${kind}`;
  }
  updateCount();
}

function updateCount() {
  const count = document.querySelector("#kh-count");
  const selected = getSelectedAsins().length;
  const filtered = getFilteredVariations().length;
  const text = `${selected} selected, ${filtered} matching variations, ${state.variations.length} discovered`;
  if (count) {
    count.textContent = text;
  }
  const footer = document.querySelector("#kh-count-footer");
  if (footer) {
    footer.textContent = text;
  }
}

function selectFiltered() {
  state.selected = new Set(getFilteredVariations().map((variation) => variation.asin));
  renderMatrix(document.querySelector("#kh-matrix"));
  renderExpandedList();
  updateCount();
}

function clearSelection() {
  state.selected.clear();
  state.optionSelections = Object.fromEntries(
    state.dimensions.map((dimension) => [dimension, new Set()])
  );
  renderMatrix(document.querySelector("#kh-matrix"));
  renderExpandedList();
  updateCount();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function compareOptionValues(a, b) {
  const numberA = String(a).match(/\d+(?:\.\d+)?/);
  const numberB = String(b).match(/\d+(?:\.\d+)?/);
  if (numberA && numberB) {
    const delta = Number(numberA[0]) - Number(numberB[0]);
    if (delta !== 0) {
      return delta;
    }
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function getOptionValues(dimension) {
  const values = new Set();
  for (const variation of state.variations) {
    const value = variation.attributes[dimension];
    if (value) {
      values.add(value);
    }
  }
  return Array.from(values).sort(compareOptionValues);
}

function getOptionMedia(dimension, value) {
  const variations = state.variations.filter((variation) => variation.attributes[dimension] === value);
  const imageVariation = variations.find(
    (variation) => variation.mediaByDimension && variation.mediaByDimension[dimension]
  );
  return {
    imageUrl: imageVariation ? imageVariation.mediaByDimension[dimension] : "",
    price: variations.find((variation) => variation.price)?.price || "",
    count: variations.length
  };
}

function isVisualDimension(dimension) {
  return /color|colour|style|pattern|flavor|scent/i.test(dimension);
}

function isSizeLikeDimension(dimension) {
  return /size|width/i.test(dimension);
}

function optionIsSelected(dimension, value) {
  const selected = state.optionSelections[dimension];
  return !!(selected && selected.has(value));
}

function getMatrixDimensions() {
  if (!state.dimensions.length) {
    return { row: "", column: "" };
  }

  const colorDimension = state.dimensions.find(isVisualDimension);
  const sizeDimension = state.dimensions.find(isSizeLikeDimension);
  const row = colorDimension || state.dimensions.find((dimension) => dimension !== sizeDimension) || state.dimensions[0];
  const column =
    (sizeDimension && sizeDimension !== row && sizeDimension) ||
    state.dimensions.find((dimension) => dimension !== row) ||
    "";

  return { row, column };
}

function variationMatchesOtherDimensions(variation, ignoredDimensions) {
  for (const dimension of state.dimensions) {
    if (ignoredDimensions.includes(dimension)) {
      continue;
    }
    const selectedValues = state.optionSelections[dimension];
    if (selectedValues && selectedValues.size && !selectedValues.has(variation.attributes[dimension])) {
      return false;
    }
  }
  return true;
}

function getCellVariations(rowDimension, rowValue, columnDimension, columnValue) {
  return state.variations.filter((variation) => {
    if (rowDimension && variation.attributes[rowDimension] !== rowValue) {
      return false;
    }
    if (columnDimension && variation.attributes[columnDimension] !== columnValue) {
      return false;
    }
    return variationMatchesOtherDimensions(variation, [rowDimension, columnDimension]);
  });
}

function toggleAsins(asins) {
  if (!asins.length) {
    return;
  }
  const allSelected = asins.every((asin) => state.selected.has(asin));
  for (const asin of asins) {
    if (allSelected) {
      state.selected.delete(asin);
    } else {
      state.selected.add(asin);
    }
  }
  renderMatrix(document.querySelector("#kh-matrix"));
  renderExpandedList();
  updateCount();
}

function getVariationLabel(variation, dimensions = state.dimensions) {
  const parts = [];
  for (const dimension of dimensions) {
    const value = variation.attributes[dimension];
    if (value) {
      parts.push(`${dimension}: ${value}`);
    }
  }
  return parts.join(", ") || variation.asin;
}

function renderOneDimensionMatrix(container, dimension) {
  const values = getOptionValues(dimension);
  const html = values
    .map((value) => {
      const variations = getCellVariations(dimension, value, "", "");
      const asins = variations.map((variation) => variation.asin);
      const selected = asins.length && asins.every((asin) => state.selected.has(asin));
      const media = getOptionMedia(dimension, value);
      const image = media.imageUrl
        ? `<span class="kh-matrix-chip-image"><img src="${escapeHtml(media.imageUrl)}" alt="${escapeHtml(value)}"></span>`
        : "";
      return `
        <button type="button"
          class="kh-matrix-chip${selected ? " kh-matrix-selected" : ""}"
          data-kh-cell-asins="${escapeHtml(asins.join(","))}">
          ${image}
          <span>${escapeHtml(value)}</span>
          ${asins.length > 1 ? `<span class="kh-option-count">${asins.length}</span>` : ""}
        </button>
      `;
    })
    .join("");

  container.innerHTML = `
    <section class="kh-matrix-section">
      <div class="kh-matrix-heading">
        <h3>${escapeHtml(dimension)}</h3>
        <span class="kh-matrix-hint">Each option maps to the selected variation ASINs.</span>
      </div>
      <div class="kh-matrix-chip-grid">${html}</div>
    </section>
  `;
}

function renderTwoDimensionMatrix(container, rowDimension, columnDimension) {
  const rowValues = getOptionValues(rowDimension);
  const columnValues = getOptionValues(columnDimension);
  const gridColumns = `minmax(220px, 260px) repeat(${columnValues.length}, 74px)`;
  const columnActions = columnValues
    .map((value) => {
      const asins = rowValues
        .flatMap((rowValue) => getCellVariations(rowDimension, rowValue, columnDimension, value))
        .map((variation) => variation.asin);
      const selected = asins.length && asins.every((asin) => state.selected.has(asin));
      const mixed = asins.length && !selected && asins.some((asin) => state.selected.has(asin));
      return `
        <button type="button"
          class="kh-axis-chip${selected ? " kh-matrix-selected" : ""}${mixed ? " kh-matrix-mixed" : ""}"
          data-kh-cell-asins="${escapeHtml(asins.join(","))}"
          title="Select ${escapeHtml(columnDimension)} ${escapeHtml(value)}">
          <span>${escapeHtml(value)}</span>
          ${asins.length > 1 ? `<span class="kh-option-count">${asins.length}</span>` : ""}
        </button>
      `;
    })
    .join("");
  const headerCells = columnValues
    .map((value) => {
      const asins = rowValues
        .flatMap((rowValue) => getCellVariations(rowDimension, rowValue, columnDimension, value))
        .map((variation) => variation.asin);
      const selected = asins.length && asins.every((asin) => state.selected.has(asin));
      const mixed = asins.length && !selected && asins.some((asin) => state.selected.has(asin));
      return `
        <button type="button"
          class="kh-matrix-col-head${selected ? " kh-matrix-selected" : ""}${mixed ? " kh-matrix-mixed" : ""}"
          data-kh-cell-asins="${escapeHtml(asins.join(","))}">
          ${escapeHtml(value)}
        </button>
      `;
    })
    .join("");

  const rows = rowValues
    .map((rowValue) => {
      const rowVariations = columnValues.flatMap((columnValue) =>
        getCellVariations(rowDimension, rowValue, columnDimension, columnValue)
      );
      const rowAsins = rowVariations.map((variation) => variation.asin);
      const rowSelected = rowAsins.length && rowAsins.every((asin) => state.selected.has(asin));
      const rowMixed = rowAsins.length && !rowSelected && rowAsins.some((asin) => state.selected.has(asin));
      const media = getOptionMedia(rowDimension, rowValue);
      const image = media.imageUrl
        ? `<span class="kh-matrix-row-image"><img src="${escapeHtml(media.imageUrl)}" alt="${escapeHtml(rowValue)}"></span>`
        : "";
      const rowHeader = `
        <button type="button"
          class="kh-matrix-row-head${rowSelected ? " kh-matrix-selected" : ""}${rowMixed ? " kh-matrix-mixed" : ""}"
          data-kh-cell-asins="${escapeHtml(rowAsins.join(","))}">
          ${image}
          <span class="kh-matrix-row-label">${escapeHtml(rowValue)}</span>
        </button>
      `;
      const cells = columnValues
        .map((columnValue) => {
          const variations = getCellVariations(rowDimension, rowValue, columnDimension, columnValue);
          const asins = variations.map((variation) => variation.asin);
          const selected = asins.length && asins.every((asin) => state.selected.has(asin));
          const mixed = asins.length && !selected && asins.some((asin) => state.selected.has(asin));
          const first = variations[0];
          const label = first ? getVariationLabel(first, [rowDimension, columnDimension]) : "";
          const price = first && first.price ? `<span class="kh-matrix-price">${escapeHtml(first.price)}</span>` : "";
          return `
            <button type="button"
              class="kh-matrix-cell${selected ? " kh-matrix-selected" : ""}${mixed ? " kh-matrix-mixed" : ""}"
              ${asins.length ? "" : "disabled"}
              data-kh-cell-asins="${escapeHtml(asins.join(","))}"
              title="${escapeHtml(label)}">
              <span>${selected ? "Selected" : asins.length ? "Add" : "-"}</span>
              ${price}
              ${asins.length > 1 ? `<span class="kh-option-count">${asins.length}</span>` : ""}
            </button>
          `;
        })
        .join("");
      return `${rowHeader}${cells}`;
    })
    .join("");

  container.innerHTML = `
    <section class="kh-matrix-section">
      <div class="kh-matrix-heading">
        <h3>${escapeHtml(rowDimension)} x ${escapeHtml(columnDimension)}</h3>
        <span class="kh-matrix-hint">Click a cell to include or exclude that exact combination.</span>
      </div>
      <div class="kh-matrix-axis">
        <div class="kh-axis-label">${escapeHtml(columnDimension)}</div>
        <div class="kh-axis-chip-grid">${columnActions}</div>
      </div>
      <div class="kh-matrix-wrap">
        <div class="kh-matrix-grid" style="grid-template-columns:${escapeHtml(gridColumns)}">
          <div class="kh-matrix-corner">${escapeHtml(rowDimension)} / ${escapeHtml(columnDimension)}</div>
          ${headerCells}
          ${rows}
        </div>
      </div>
    </section>
  `;
}

function renderOtherDimensionFilters(container, matrixDimensions) {
  if (!container) {
    return;
  }

  const otherDimensions = state.dimensions.filter((dimension) => !matrixDimensions.includes(dimension));
  if (!otherDimensions.length) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = otherDimensions
    .map((dimension) => {
      const values = getOptionValues(dimension);
      const options = values
        .map((value) => `
          <button class="kh-option${optionIsSelected(dimension, value) ? " kh-option-selected" : ""} kh-option-size"
            type="button"
            data-kh-option="${escapeHtml(dimension)}"
            data-kh-value="${escapeHtml(value)}"
            aria-pressed="${optionIsSelected(dimension, value) ? "true" : "false"}">
            <span class="kh-option-label">${escapeHtml(value)}</span>
          </button>
        `)
        .join("");
      return `
        <section class="kh-option-section">
          <div class="kh-option-section-header">
            <h3>${escapeHtml(dimension)}</h3>
          </div>
          <div class="kh-option-grid">${options}</div>
        </section>
      `;
    })
    .join("");

  container.querySelectorAll("[data-kh-option]").forEach((button) => {
    button.addEventListener("click", () => {
      const dimension = button.dataset.khOption;
      const value = button.dataset.khValue;
      const selected = new Set(state.optionSelections[dimension] || []);
      if (!selected.size) {
        selected.add(value);
      } else if (selected.has(value)) {
        selected.delete(value);
      } else {
        selected.add(value);
      }
      state.optionSelections[dimension] = selected;
      selectFiltered();
    });
  });
}

function renderMatrix(container) {
  if (!container) {
    return;
  }

  if (!state.dimensions.length) {
    container.innerHTML =
      "<div class='kh-status'>No variation labels were found. Paste ASINs manually, or rescan after Amazon finishes loading the variation controls.</div>";
    renderOtherDimensionFilters(document.querySelector("#kh-other-options"), []);
    return;
  }

  const { row, column } = getMatrixDimensions();
  if (row && column) {
    renderTwoDimensionMatrix(container, row, column);
  } else {
    renderOneDimensionMatrix(container, row || state.dimensions[0]);
  }

  container.querySelectorAll("[data-kh-cell-asins]").forEach((button) => {
    button.addEventListener("click", () => {
      toggleAsins(button.dataset.khCellAsins.split(",").filter(Boolean));
    });
  });

  renderOtherDimensionFilters(document.querySelector("#kh-other-options"), [row, column].filter(Boolean));
}

function attributeSummary(variation) {
  const parts = [];
  for (const dimension of state.dimensions) {
    const value = variation.attributes[dimension];
    if (value) {
      parts.push(`<strong>${escapeHtml(dimension)}:</strong> ${escapeHtml(value)}`);
    }
  }
  return parts.length ? parts.join("<br>") : "<span class='kh-empty-inline'>No attributes found</span>";
}

function renderExpandedList() {
  const tbody = document.querySelector("#kh-expanded-body");
  if (!tbody) {
    return;
  }

  const selectedVariations = state.variations.filter((variation) => state.selected.has(variation.asin));
  if (!selectedVariations.length) {
    tbody.innerHTML = `<tr><td colspan="3" class="kh-empty">No discovered variations are selected.</td></tr>`;
    updateCount();
    return;
  }

  tbody.innerHTML = selectedVariations
    .map((variation) => {
      return `
        <tr>
          <td><input type="checkbox" data-kh-asin="${escapeHtml(variation.asin)}" checked></td>
          <td class="kh-asin">${escapeHtml(variation.asin)}</td>
          <td class="kh-attrs">${attributeSummary(variation)}</td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-kh-asin]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        state.selected.add(checkbox.dataset.khAsin);
      } else {
        state.selected.delete(checkbox.dataset.khAsin);
      }
      renderMatrix(document.querySelector("#kh-matrix"));
      updateCount();
    });
  });

  updateCount();
}

function setSending(isSending) {
  state.sending = isSending;
  document.querySelectorAll("[data-kh-send]").forEach((button) => {
    button.disabled = isSending;
    button.textContent = isSending ? "Sending..." : "Send To Keepa";
  });
}

async function sendBatch() {
  const asinList = getSelectedAsins();
  if (!asinList.length) {
    setStatus("Select at least one variation or paste ASINs before sending.", "error");
    return;
  }

  setSending(true);
  setStatus("Sending selected ASINs to the Keepa frame...", "info");

  try {
    const response = await browser.runtime.sendMessage({
      type: "KEEPA_HELPER_BATCH_FROM_AMAZON",
      payload: {
        domainId: getDomainId(),
        asinList,
        timeoutMs: 120000
      }
    });

    if (!response || response.ok === false) {
      throw new Error((response && response.error) || "Keepa did not accept the batch request.");
    }

    setStatus(response.message || `Submitted ${asinList.length} ASINs to Keepa.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  } finally {
    setSending(false);
  }
}

function renderPanel() {
  const existing = document.getElementById(KH_ROOT_ID);
  if (existing) {
    existing.remove();
  }

  const root = document.createElement("div");
  root.id = KH_ROOT_ID;
  root.className = state.open ? "kh-open" : "";
  root.innerHTML = `
    <button class="kh-launcher" type="button">Keepa Batch</button>
    <section class="kh-panel" aria-label="Keepa batch variation tracker">
      <div class="kh-header">
        <div>
          <div class="kh-title">Keepa Batch Variation Tracker</div>
          <div id="kh-count" class="kh-count"></div>
        </div>
        <div class="kh-header-actions">
          <button class="kh-button kh-button-secondary" type="button" data-kh-rescan>Rescan</button>
          <button class="kh-icon-button" type="button" data-kh-close title="Close">x</button>
        </div>
      </div>
      <div class="kh-body">
        <div id="kh-status" class="kh-status kh-${escapeHtml(state.statusKind)}">${escapeHtml(state.status)}</div>
        <div id="kh-matrix" class="kh-matrix"></div>
        <div id="kh-other-options" class="kh-options"></div>
        <div class="kh-field">
          <label for="kh-manual-asins">Manual ASINs</label>
          <textarea id="kh-manual-asins" placeholder="Optional: paste exact variation ASINs or Amazon URLs"></textarea>
        </div>
        <details class="kh-expanded">
          <summary>Selected ASIN details</summary>
          <div class="kh-table-wrap">
            <table class="kh-table">
              <thead>
                <tr>
                  <th></th>
                  <th>ASIN</th>
                  <th>Variation</th>
                </tr>
              </thead>
              <tbody id="kh-expanded-body"></tbody>
            </table>
          </div>
        </details>
      </div>
      <div class="kh-footer">
        <span class="kh-count" id="kh-count-footer"></span>
        <div class="kh-footer-actions">
          <button class="kh-button kh-button-secondary" type="button" data-kh-select-filtered>Select Matching</button>
          <button class="kh-button kh-button-secondary" type="button" data-kh-clear>Clear</button>
          <button class="kh-button" type="button" data-kh-send>Send To Keepa</button>
        </div>
      </div>
    </section>
  `;

  document.documentElement.appendChild(root);

  root.querySelector(".kh-launcher").addEventListener("click", () => {
    state.open = true;
    root.classList.add("kh-open");
  });
  root.querySelector("[data-kh-close]").addEventListener("click", () => {
    state.open = false;
    root.classList.remove("kh-open");
  });
  root.querySelector("[data-kh-rescan]").addEventListener("click", () => {
    initializeState(true);
  });
  root.querySelector("[data-kh-select-filtered]").addEventListener("click", selectFiltered);
  root.querySelector("[data-kh-clear]").addEventListener("click", clearSelection);
  root.querySelector("[data-kh-send]").addEventListener("click", sendBatch);
  root.querySelector("#kh-manual-asins").addEventListener("input", updateCount);

  renderMatrix(root.querySelector("#kh-matrix"));
  renderExpandedList();
  updateCount();
}

function initializeState(keepOpen = false) {
  state.open = keepOpen || state.open;
  state.variations = discoverVariations();
  state.dimensions = getDimensions(state.variations);
  state.optionSelections = Object.fromEntries(
    state.dimensions.map((dimension) => [dimension, new Set()])
  );
  state.selected = new Set();
  state.status = state.variations.length
    ? "Fill the Keepa Track tab for one variation, then choose color/size rows, columns, or cells here."
    : "No variation ASINs were discovered yet. Try Rescan or paste ASINs manually.";
  state.statusKind = state.variations.length ? "info" : "error";
  renderPanel();
}

function initWhenReady() {
  const asin = getCurrentAsin();
  if (!asin && !/\/dp\/|\/gp\/product\//.test(location.pathname)) {
    return;
  }
  initializeState(false);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initWhenReady, { once: true });
} else {
  initWhenReady();
}

window.setTimeout(() => {
  if (!document.getElementById(KH_ROOT_ID)) {
    initWhenReady();
  }
}, 2500);
