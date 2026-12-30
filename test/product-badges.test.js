const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ejs = require("ejs");

test("las etiquetas dependen de la selección y no de la posición ni de destacado", () => {
  for (const [file, marker, end] of [
    ["views/store/home.ejs", "<% if (product.hasCustomization || product.bestSeller || product.isNew || pPricing.hasOffer)", '<%- include("../partials/store-card-art"'],
    ["views/store/home.ejs", "<% if (product.hasCustomization || product.bestSeller || product.isNew || fragrancePricing.hasOffer)", '<%- include("../partials/store-card-art"'],
    ["views/store/shop.ejs", "<% if (product.hasCustomization || product.bestSeller || product.isNew || unavailable || sPricing.hasOffer)", '<%- include("../partials/store-card-art"']
  ]) {
    const source = fs.readFileSync(file, "utf8");
    const start = source.indexOf(marker);
    assert.notEqual(start, -1);
    const section = source.slice(start, source.indexOf(end, start));
    for (const [bestSeller, isNew, hasCustomization] of [[false, false, false], [true, false, true], [false, true, false], [true, true, true]]) {
      const html = ejs.render(section, { product: { bestSeller, isNew, hasCustomization, featured: true }, index: 0, unavailable: false, pPricing: {}, fragrancePricing: {}, sPricing: {}, formatCurrency: String });
      assert.equal(html.includes("Más vendido"), bestSeller);
      assert.equal(html.includes("Nuevo"), isNew);
      assert.equal(html.includes("Personalizable"), hasCustomization);
    }
  }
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
