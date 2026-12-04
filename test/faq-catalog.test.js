const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ejs = require("ejs");
const defaults = require("../src/services/default-faq");

test("preguntas iniciales conservan el contenido público", () => {
  const home = fs.readFileSync("views/store/home.ejs", "utf8");
  assert.equal(defaults.length, 5);
  for (const item of defaults) {
    assert.ok(home.includes(item.question));
    assert.ok(home.includes(item.answer));
  }
  assert.match(home, /Array\.isArray\(siteSettings\?\.faqItems\)/);
  assert.match(home, /<%= item\.question %>/);
  assert.match(home, /<%= item\.answer %>/);
  ejs.compile(home);
});

test("el catálogo utiliza la descripción de la categoría seleccionada", () => {
  const source = fs.readFileSync("views/store/shop.ejs", "utf8");
  assert.match(source, /selectedCategory\?\.description \? t\(selectedCategory\.description\)/);
  assert.match(source, /<%= description %>/);
  ejs.compile(source);
});
