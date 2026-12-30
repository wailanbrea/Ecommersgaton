const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ejs = require("ejs");

test("las etiquetas dependen de la selección y no de la posición ni de destacado", () => {
  for (const [file, marker, end] of [
    ["views/store/home.ejs", "<% if (pUnavailable || product.hasCustomization || product.bestSeller || product.isNew || pPricing.hasOffer)", '<%- include("../partials/store-card-art"'],
    ["views/store/home.ejs", "<% if (fUnavailable || product.hasCustomization || product.bestSeller || product.isNew || fragrancePricing.hasOffer)", '<%- include("../partials/store-card-art"'],
    ["views/store/shop.ejs", "<% if (unavailable || product.hasCustomization || product.bestSeller || product.isNew || sPricing.hasOffer)", '<%- include("../partials/store-card-art"']
  ]) {
    const source = fs.readFileSync(file, "utf8");
    const start = source.indexOf(marker);
    assert.notEqual(start, -1);
    const section = source.slice(start, source.indexOf(end, start));
    for (const [bestSeller, isNew, hasCustomization, unavailable] of [
      [false, false, false, false],
      [true, false, true, false],
      [false, true, false, false],
      [true, true, true, true]
    ]) {
      const html = ejs.render(section, {
        product: { bestSeller, isNew, hasCustomization, featured: true, outOfStock: unavailable },
        index: 0,
        pUnavailable: unavailable,
        fUnavailable: unavailable,
        unavailable,
        pPricing: {},
        fragrancePricing: {},
        sPricing: {},
        formatCurrency: String
      });
      assert.equal(html.includes("Más vendido"), bestSeller);
      assert.equal(html.includes("Nuevo"), isNew);
      assert.equal(html.includes("Agotado"), unavailable);
      assert.equal(html.includes("Personalizable"), hasCustomization && !unavailable);
    }
  }
});

test("admin/products/index.ejs muestra badges de Destacado, Más vendido y Nuevo fuera del producto", () => {
  const source = fs.readFileSync("views/admin/products/index.ejs", "utf8");
  assert.match(source, /product\.featured[\s\S]*Destacado/);
  assert.match(source, /product\.bestSeller[\s\S]*Más vendido/);
  assert.match(source, /product\.isNew[\s\S]*Nuevo/);
});

test("ambos formularios ofrecen controles independientes", () => {
  for (const file of ["views/admin/products/new.ejs", "views/admin/products/edit.ejs"]) {
    const source = fs.readFileSync(file, "utf8");
    for (const name of ["featured", "bestSeller", "isNew"]) {
      assert.match(source, new RegExp(`type="checkbox" name="${name}"`));
    }
    ejs.compile(source, { filename: file });
  }
});
