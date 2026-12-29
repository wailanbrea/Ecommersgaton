const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ejs = require("ejs");

const { deleteProductWithConnection } = require("../src/services/catalogSku");

function createFakeConnection({ productExists = true, variantIds = [] } = {}) {
  const calls = [];
  return {
    calls,
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT id FROM products WHERE id=? FOR UPDATE")) {
        return [[productExists ? { id: params[0] } : undefined]];
      }
      if (sql.startsWith("SELECT id FROM product_variants WHERE product_id=? LIMIT 1")) {
        return [[variantIds.length ? { id: variantIds[0] } : undefined]];
      }
      if (sql.startsWith("SELECT id FROM product_variants WHERE product_id=? FOR UPDATE")) {
        return [variantIds.map((id) => ({ id }))];
      }
      return [{ affectedRows: 1 }];
    }
  };
}

test("deleteProductWithConnection en modo normal archiva cuando existen variantes", async () => {
  const conn = createFakeConnection({ productExists: true, variantIds: ["v1"] });
  const result = await deleteProductWithConnection(conn, "prod-1", { permanent: false });
  assert.equal(result, "archived");
  assert.equal(conn.calls.length, 3);
  assert.match(conn.calls[2].sql, /^UPDATE products SET active=0/);
});

test("deleteProductWithConnection en modo definitivo elimina dependencias hijo->padre y retorna deleted", async () => {
  const conn = createFakeConnection({ productExists: true, variantIds: ["v1", "v2"] });
  const result = await deleteProductWithConnection(conn, "prod-1", { permanent: true });
  assert.equal(result, "deleted");

  const sqls = conn.calls.map((c) => c.sql);
  assert.deepEqual(sqls, [
    "SELECT id FROM products WHERE id=? FOR UPDATE",
    "SELECT id FROM product_variants WHERE product_id=? FOR UPDATE",
    "DELETE FROM inventory_ledger WHERE variant_id IN (?,?)",
    "DELETE FROM inventory_reservation_lines WHERE variant_id IN (?,?)",
    "DELETE FROM inventory_balances WHERE variant_id IN (?,?)",
    "DELETE FROM product_variants WHERE product_id=?",
    "DELETE FROM reviews WHERE product_id=?",
    "DELETE FROM inventory_movements WHERE product_id=?",
    "DELETE FROM products WHERE id=?"
  ]);
  assert.deepEqual(conn.calls[2].params, ["v1", "v2"]);
  assert.deepEqual(conn.calls[8].params, ["prod-1"]);
});

test("views/admin/products/index.ejs muestra Eliminar definitivo y Retirar solo en activos", async () => {
  const templatePath = path.resolve(__dirname, "../views/admin/products/index.ejs");
  const html = await ejs.renderFile(templatePath, {
    products: [
      { _id: "p-active", name: "Collar Activo", slug: "collar-activo", basePrice: 1000, stock: 5, active: true },
      { _id: "p-inactive", name: "Collar Inactivo", slug: "collar-inactivo", basePrice: 900, stock: 0, active: false }
    ],
    categoryMap: {},
    adminCsrfToken: "csrf-test-token",
    safePublicUrl: (u) => u || "",
    adminUser: { name: "Admin", email: "admin@test.local" },
    adminPermissions: ["products.view", "products.edit", "products.delete", "products.create"],
    canAdmin: () => true,
    adminCurrentPath: "/admin/products",
    adminPageTitle: "Productos",
    currentAdminEmail: "admin@test.local",
    siteSettings: { brandName: "GATÓN DO" }
  });

  assert.match(html, /name="mode" value="permanent"/);
  assert.equal((html.match(/>[\s]*Eliminar[\s]*<\/button>/g) || []).length, 2);
  assert.equal((html.match(/>[\s]*Retirar[\s]*<\/button>/g) || []).length, 1);
  assert.equal((html.match(/name="_csrf" value="csrf-test-token"/g) || []).length, 4);
});
