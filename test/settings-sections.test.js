const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ejs = require("ejs");

test("la configuración conserva sus secciones desplegables dentro del formulario", () => {
  const source = fs.readFileSync("views/admin/settings/edit.ejs", "utf8");
  ejs.compile(source, { filename: "views/admin/settings/edit.ejs" });
  for (const id of ["seasonSection", "heroSection", "identitySection", "storySection", "homeSections", "contactSection", "faqSection", "defaultFontsSection", "shippingSection"]) {
    assert.match(source, new RegExp(`<section id="${id}" class="set-card">\\s*<details><summary>[^<]+</summary>`));
  }
  assert.match(source, /openSettingsSection\(location\.hash\)/);
  assert.match(source, /addEventListener\('invalid'/);
  assert.equal((source.match(/<\/details>/g) || []).length, 9);
  assert.match(source, /name="heroMediaOverText"/);

  const homeSource = fs.readFileSync("views/store/home.ejs", "utf8");
  assert.match(homeSource, /ref10-hero--media-only/);
});
