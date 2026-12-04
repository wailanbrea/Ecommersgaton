const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const template = fs.readFileSync(path.join(__dirname, "../views/admin/settings/edit.ejs"), "utf8");
const section = template.slice(template.indexOf("<%\n        const season ="), template.indexOf('<section id="heroSection"'));

test("el selector ofrece destinos existentes y conserva el destino guardado", () => {
  const render = (buttonUrl) => ejs.render(section, { formData: { seasonBanner: { buttonUrl } } });
  assert.match(render("#joyeria"), /value="#joyeria"\s+selected/);
  assert.match(render(""), /value="#joyeria"\s+selected/);
  assert.match(render("/shop?category=todo"), /value="\/shop\?category=todo"\s+selected/);
  assert.match(render("https://example.com/antiguo"), /value="https:\/\/example.com\/antiguo" selected>Conservar destino actual/);
  const home = fs.readFileSync(path.join(__dirname, "../views/store/home.ejs"), "utf8");
  for (const id of ["inicio", "coleccion", "joyeria", "fragancias", "historia", "como-funciona", "clientes", "faq", "contacto"]) {
    assert.ok(home.includes(`id="${id}"`), `Falta la sección ${id}`);
    assert.ok(render("").includes(`value="#${id}"`), `Falta la opción ${id}`);
  }
});
