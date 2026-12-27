const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const {
  normalizeVolumeDiscounts,
  buildVolumeDiscountsFromBody,
  calculateProductVolumeDiscount,
  calculateCartVolumeDiscounts
} = require("../src/utils/volumeDiscounts");

test("normalizeVolumeDiscounts y buildVolumeDiscountsFromBody limpian moneda, ordenan y filtran inválidos", () => {
  const tiers = buildVolumeDiscountsFromBody({
    volumeMinQuantity: ["1", "3", "2", "2"],
    volumeBundlePrice: ["500", "RD$ 2,500.00", "1850", "1,790"],
    volumeLabel: ["Inválido", "Trío", "Viejo", "Par personalizado"]
  });

  assert.deepEqual(tiers, [
    { minQuantity: 2, bundlePrice: 1790, bundlePriceMinor: 179000, label: "Par personalizado" },
    { minQuantity: 3, bundlePrice: 2500, bundlePriceMinor: 250000, label: "Trío" }
  ]);
  assert.deepEqual(normalizeVolumeDiscounts(null), []);
});

test("calculateCartVolumeDiscounts combina variantes distintas del mismo producto (ej. Dorado + Plateado 2 por 1790)", () => {
  const product = {
    _id: "anillo-vinculo-id",
    name: "Anillos Vínculo",
    slug: "anillo-vinculo",
    volumeDiscounts: [{ minQuantity: 2, bundlePrice: 1790, label: "Par personalizado" }]
  };

  const cart = [
    {
      productId: "anillo-vinculo-id",
      productName: "Anillos Vínculo",
      productSlug: "anillo-vinculo",
      quantity: 1,
      baseUnitPrice: 990,
      customizationSurcharge: 0,
      unitPrice: 990,
      lineTotal: 990,
      variantLabel: "Dorado"
    },
    {
      productId: "anillo-vinculo-id",
      productName: "Anillos Vínculo",
      productSlug: "anillo-vinculo",
      quantity: 1,
      baseUnitPrice: 990,
      customizationSurcharge: 100,
      unitPrice: 1090,
      lineTotal: 1090,
      variantLabel: "Plateado"
    }
  ];

  const pricing = calculateCartVolumeDiscounts(cart, new Map([[product._id, product]]));
  assert.equal(pricing.grossSubtotal, 2080);
  assert.equal(pricing.discountTotal, 190);
  // 1790 del par + 100 del recargo adicional de personalización = 1890
  assert.equal(pricing.netSubtotal, 1890);
  assert.equal(pricing.appliedDiscounts.length, 1);
  assert.equal(pricing.appliedDiscounts[0].packs[0].label, "Par personalizado");
  assert.equal(pricing.upsellHints.length, 0);
});

test("calculateProductVolumeDiscount maneja múltiples packs, sobrantes, escalas óptimas y nunca encarece", () => {
  const tiers = [
    { minQuantity: 2, bundlePrice: 1790 },
    { minQuantity: 3, bundlePrice: 2500 }
  ];

  // 4 unidades a 990 con solo pack de 2 = 2 packs de 2 (3580) => ahorro 380
  const fourTwoPacks = calculateProductVolumeDiscount([99000, 99000, 99000, 99000], [{ minQuantity: 2, bundlePrice: 1790 }]);
  assert.equal(fourTwoPacks.discountMinor, 38000);

  // Con ambos tiers [2x1790, 3x2500], 4 unidades elige 1 pack de 3 + 1 suelta (ahorro 470 > 380)
  const fourOptimal = calculateProductVolumeDiscount([99000, 99000, 99000, 99000], tiers);
  assert.equal(fourOptimal.discountMinor, 47000);

  // 3 unidades a 990 = 2970 -> 1 pack de 3 (2500) => ahorro 470 (mejor que pack de 2 + 1 suelto)
  const three = calculateProductVolumeDiscount([99000, 99000, 99000], tiers);
  assert.equal(three.discountMinor, 47000);
  assert.equal(three.appliedPacks[0].minQuantity, 3);

  // Si bundlePrice >= regularSum, no aplica descuento negativo
  const noDiscount = calculateProductVolumeDiscount([80000, 80000], [{ minQuantity: 2, bundlePrice: 1790 }]);
  assert.equal(noDiscount.discountMinor, 0);
});

test("calculateCartVolumeDiscounts genera upsellHint cuando falta 1 unidad para completar el pack", () => {
  const product = {
    _id: "anillo-vinculo-id",
    name: "Anillos Vínculo",
    slug: "anillo-vinculo",
    volumeDiscounts: [{ minQuantity: 2, bundlePrice: 1790, label: "Par personalizado" }]
  };
  const cart = [
    {
      productId: "anillo-vinculo-id",
      productName: "Anillos Vínculo",
      productSlug: "anillo-vinculo",
      quantity: 1,
      baseUnitPrice: 990,
      unitPrice: 990,
      lineTotal: 990
    }
  ];

  const pricing = calculateCartVolumeDiscounts(cart, { [product._id]: product });
  assert.equal(pricing.discountTotal, 0);
  assert.equal(pricing.upsellHints.length, 1);
  assert.equal(pricing.upsellHints[0].missingQty, 1);
  assert.equal(pricing.upsellHints[0].targetQty, 2);
  assert.equal(pricing.upsellHints[0].estimatedSavings, 190);
});

test("product-detail.ejs y basket-panel.ejs renderizan ofertas por cantidad y descuento correctamente", () => {
  const pdHtml = ejs.render(fs.readFileSync("views/store/product-detail.ejs", "utf8"), {
    siteSettings: { brandName: "GATON DO" },
    categories: [],
    category: { name: "Anillos", slug: "anillos" },
    product: {
      name: "Anillos Vínculo",
      slug: "anillo-vinculo",
      basePrice: 990,
      compareAtPrice: 0,
      mainImageUrl: "/images/logo-gatondo-color.png",
      hasCustomization: false,
      hasVariants: false,
      variants: [],
      gallery: [],
      volumeDiscounts: [{ minQuantity: 2, bundlePrice: 1790, label: "Par personalizado" }]
    },
    reviews: [],
    relatedProducts: [],
    defaultVariant: null,
    defaultVariantIndex: null,
    defaultPrice: 990,
    defaultCompareAt: 0,
    defaultImage: "/images/logo-gatondo-color.png",
    defaultStock: 10,
    defaultVariantUnavailable: false,
    productUnavailable: false,
    engraving: { fields: [], photoSlots: [], fonts: [], unavailable: false },
    engravingInvalid: false,
    engravingUploadInvalid: false,
    initialWhatsAppUrl: "https://wa.me/18493306269",
    cartAdded: true,
    stockLimited: false,
    stockUnavailable: false,
    reviewSubmitted: false,
    reviewInvalid: false,
    reviewError: false,
    volumeDiscounts: [{ minQuantity: 2, bundlePrice: 1790, label: "Par personalizado" }],
    productCartQuantity: 1,
    safePublicUrl: (u, fb = "") => (u ? String(u) : fb),
    formatCurrency: (n) => `RD$ ${Number(n || 0).toFixed(2)}`,
    resolveProductDisplayPricing: () => ({ salePrice: 990, regularPrice: 0, hasOffer: false }),
    isVariantUnavailable: () => false,
    getVariantStock: () => 10,
    headerCategories: [],
    publicCategories: [],
    cartCount: 1,
    basketLines: [],
    basketShippingOptions: []
  }, { filename: path.resolve("views/store/product-detail.ejs") });

  assert.match(pdHtml, /Par personalizado/);
  assert.match(pdHtml, /1,790\.00/);
  assert.match(pdHtml, /Agrega 1 unidad más/);

  const basketHtml = ejs.render(fs.readFileSync("views/partials/basket-panel.ejs", "utf8"), {
    basketLines: [
      { productId: "p1", productName: "Anillos Vínculo", cartKey: "a", quantity: 1, unitPrice: 990 },
      { productId: "p1", productName: "Anillos Vínculo", cartKey: "b", quantity: 1, unitPrice: 990 }
    ],
    basketPricing: {
      grossSubtotal: 1980,
      discountTotal: 190,
      netSubtotal: 1790,
      appliedDiscounts: [{ packs: [{ minQuantity: 2, label: "Par personalizado" }] }]
    },
    basketShippingOptions: [{ name: "Retiro", price: 0, active: true }],
    formatCurrency: (n) => `RD$ ${Number(n || 0).toFixed(2)}`
  });
  assert.match(basketHtml, /Par personalizado/);
  assert.match(basketHtml, /−RD\$ 190\.00/);
  assert.match(basketHtml, /RD\$ 1790\.00/);
});
