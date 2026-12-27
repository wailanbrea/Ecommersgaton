const { toMinorUnits, fromMinorUnits } = require("../services/engraving");

function ensureArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === "") return [];
  return [value];
}

function parsePositiveMoney(value) {
  const cleaned = String(value ?? "")
    .replace(/rd\$/gi, "")
    .replace(/[\s,]/g, "")
    .trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100) / 100;
}

function normalizeVolumeDiscounts(raw) {
  if (!Array.isArray(raw)) return [];
  const byQty = new Map();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const minQuantity = Math.trunc(Number(entry.minQuantity));
    const bundlePrice = parsePositiveMoney(entry.bundlePrice);
    if (!Number.isInteger(minQuantity) || minQuantity < 2 || minQuantity > 100) continue;
    if (bundlePrice <= 0) continue;

    const bundlePriceMinor = toMinorUnits(bundlePrice);
    if (!bundlePriceMinor || bundlePriceMinor <= 0) continue;

    const label = String(entry.label || "").trim().slice(0, 80);
    byQty.set(minQuantity, {
      minQuantity,
      bundlePrice: fromMinorUnits(bundlePriceMinor),
      bundlePriceMinor,
      label
    });
  }

  return Array.from(byQty.values()).sort((a, b) => a.minQuantity - b.minQuantity);
}

function buildVolumeDiscountsFromBody(body = {}) {
  const quantities = ensureArray(body.volumeMinQuantity);
  const prices = ensureArray(body.volumeBundlePrice);
  const labels = ensureArray(body.volumeLabel);
  const count = Math.max(quantities.length, prices.length, labels.length);
  const rows = [];

  for (let i = 0; i < count; i += 1) {
    rows.push({
      minQuantity: quantities[i],
      bundlePrice: prices[i],
      label: labels[i]
    });
  }

  return normalizeVolumeDiscounts(rows);
}

function calculateProductVolumeDiscount(unitBasePricesMinor = [], tiers = []) {
  const normalizedTiers = normalizeVolumeDiscounts(tiers);
  const prices = (Array.isArray(unitBasePricesMinor) ? unitBasePricesMinor : [])
    .map((v) => Math.max(0, Math.trunc(Number(v || 0))))
    .sort((a, b) => a - b);
  const n = prices.length;

  if (!n || !normalizedTiers.length) {
    return { discountMinor: 0, appliedPacks: [] };
  }

  const prefix = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) {
    prefix[i + 1] = prefix[i] + prices[i];
  }

  const dp = new Array(n + 1).fill(0);
  const choice = new Array(n + 1).fill(null);

  for (let i = 1; i <= n; i += 1) {
    dp[i] = dp[i - 1];
    choice[i] = { prev: i - 1, tier: null, savings: 0 };

    for (const tier of normalizedTiers) {
      const k = tier.minQuantity;
      if (k > i) continue;
      const regularSliceMinor = prefix[i] - prefix[i - k];
      const savings = regularSliceMinor - tier.bundlePriceMinor;
      if (savings <= 0) continue;

      const candidate = dp[i - k] + savings;
      if (candidate > dp[i]) {
        dp[i] = candidate;
        choice[i] = { prev: i - k, tier, savings };
      }
    }
  }

  const packMap = new Map();
  let cursor = n;
  while (cursor > 0 && choice[cursor]) {
    const step = choice[cursor];
    if (step.tier) {
      const key = step.tier.minQuantity;
      const existing = packMap.get(key) || {
        minQuantity: step.tier.minQuantity,
        count: 0,
        bundlePrice: step.tier.bundlePrice,
        bundlePriceMinor: step.tier.bundlePriceMinor,
        label: step.tier.label,
        savingsMinor: 0
      };
      existing.count += 1;
      existing.savingsMinor += step.savings;
      packMap.set(key, existing);
    }
    cursor = step.prev;
  }

  return {
    discountMinor: dp[n],
    appliedPacks: Array.from(packMap.values()).sort((a, b) => a.minQuantity - b.minQuantity)
  };
}

function calculateCartVolumeDiscounts(cartItems = [], productsById = {}) {
  const items = Array.isArray(cartItems) ? cartItems : [];
  const productLookup = productsById instanceof Map
    ? productsById
    : new Map(Object.entries(productsById || {}));

  let grossSubtotalMinor = 0;
  const groups = new Map();

  for (const item of items) {
    if (!item || item.stockUnavailable) continue;
    const qty = Math.max(1, Math.trunc(Number(item.quantity || 1)));
    const unitPriceMinor = item.unitPriceMinor !== undefined
      ? Math.max(0, Math.trunc(Number(item.unitPriceMinor || 0)))
      : (toMinorUnits(item.unitPrice) || 0);
    const lineMinor = item.lineTotalMinor !== undefined
      ? Math.max(0, Math.trunc(Number(item.lineTotalMinor || 0)))
      : (toMinorUnits(item.lineTotal) ?? (unitPriceMinor * qty));

    grossSubtotalMinor += lineMinor;

    const pid = String(item.productId || "");
    if (!pid) continue;

    let baseMinor;
    if (item.baseUnitPriceMinor !== undefined) {
      baseMinor = Math.max(0, Math.trunc(Number(item.baseUnitPriceMinor || 0)));
    } else if (item.baseUnitPrice !== undefined) {
      baseMinor = toMinorUnits(item.baseUnitPrice) ?? unitPriceMinor;
    } else {
      const surchargeMinor = toMinorUnits(item.customizationSurcharge || 0) || 0;
      baseMinor = Math.max(0, unitPriceMinor - surchargeMinor);
    }

    if (!groups.has(pid)) {
      groups.set(pid, {
        productId: pid,
        productName: String(item.productName || "Producto"),
        productSlug: String(item.productSlug || ""),
        unitBasePricesMinor: []
      });
    }
    const group = groups.get(pid);
    for (let i = 0; i < qty; i += 1) {
      group.unitBasePricesMinor.push(baseMinor);
    }
  }

  let discountTotalMinor = 0;
  const appliedDiscounts = [];
  const upsellHints = [];

  for (const [pid, group] of groups.entries()) {
    const product = productLookup.get(pid);
    const tiers = normalizeVolumeDiscounts(product?.volumeDiscounts);
    if (!tiers.length) continue;

    const result = calculateProductVolumeDiscount(group.unitBasePricesMinor, tiers);
    if (result.discountMinor > 0) {
      discountTotalMinor += result.discountMinor;
      appliedDiscounts.push({
        productId: pid,
        productName: product?.name || group.productName,
        discountMinor: result.discountMinor,
        discountAmount: fromMinorUnits(result.discountMinor),
        packs: result.appliedPacks.map((pack) => ({
          ...pack,
          savingsAmount: fromMinorUnits(pack.savingsMinor)
        }))
      });
    }

    const totalQty = group.unitBasePricesMinor.length;
    const nextTier = tiers.find((t) => t.minQuantity > totalQty);
    if (nextTier) {
      const missingQty = nextTier.minQuantity - totalQty;
      const avgBaseMinor = Math.round(
        group.unitBasePricesMinor.reduce((acc, val) => acc + val, 0) / Math.max(1, totalQty)
      );
      const estimatedRegularMinor = avgBaseMinor * nextTier.minQuantity;
      const estimatedSavingsMinor = estimatedRegularMinor - nextTier.bundlePriceMinor;
      if (estimatedSavingsMinor > 0) {
        upsellHints.push({
          productId: pid,
          productName: product?.name || group.productName,
          productSlug: product?.slug || group.productSlug,
          currentQty: totalQty,
          missingQty,
          targetQty: nextTier.minQuantity,
          bundlePrice: nextTier.bundlePrice,
          label: nextTier.label,
          estimatedSavings: fromMinorUnits(estimatedSavingsMinor)
        });
      }
    }
  }

  const netSubtotalMinor = Math.max(0, grossSubtotalMinor - discountTotalMinor);

  return {
    grossSubtotalMinor,
    discountTotalMinor,
    netSubtotalMinor,
    grossSubtotal: fromMinorUnits(grossSubtotalMinor),
    discountTotal: fromMinorUnits(discountTotalMinor),
    netSubtotal: fromMinorUnits(netSubtotalMinor),
    appliedDiscounts,
    upsellHints
  };
}

module.exports = {
  normalizeVolumeDiscounts,
  buildVolumeDiscountsFromBody,
  calculateProductVolumeDiscount,
  calculateCartVolumeDiscounts
};
