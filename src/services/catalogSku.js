const { createHash, randomBytes } = require("node:crypto");
const { pool } = require("../config/db");
const Product = require("../models/Product");
const { writeAudit } = require("./adminAccess");
const { legacyVariantKey, normalizeSku, variantSignature } = require("./legacyInventory");

async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

function catalogLines(product) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const keys = new Set();
  return (variants.length ? variants : [null]).map((variant, index) => {
    const signature = variant ? variantSignature(variant) : "";
    const key = legacyVariantKey(variant ? index : null, signature);
    if (keys.has(key)) throw new Error(`Hay variantes indistinguibles en «${product.name}».`);
    keys.add(key);
    const legacy = normalizeSku(variant ? variant.sku : product.sku);
    const generated = createHash("sha256").update(`${product._id}:${key}`).digest("hex").slice(0, 24).toUpperCase();
    return { key, variant, signature, sku: legacy || `GAT-${generated}` };
  });
}

function minor(value) {
  const amount = Math.round(Number(value || 0) * 100);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("El precio del producto no es válido.");
  return amount;
}

async function pendingLines(connection, product, lock = false) {
  const [rows] = await connection.execute(
    `SELECT id, legacy_key, sku FROM product_variants WHERE product_id=?${lock ? " FOR UPDATE" : ""}`,
    [product._id]
  );
  const mapped = new Map(rows.map(row => [row.legacy_key, row]));
  return catalogLines(product).filter(line => !mapped.get(line.key)?.sku).map(line => ({ ...line, row: mapped.get(line.key), product }));
}

async function assignLine(connection, line, actorId) {
  const { product, variant, key, row, signature, sku } = line;
  const id = row?.id || randomBytes(12).toString("hex");
  const now = new Date();
  if (row) {
    await connection.execute("UPDATE product_variants SET sku=?,sku_normalized=?,updated_at=? WHERE id=? AND sku IS NULL",
      [sku, sku, now, id]);
  } else {
    await connection.execute(
      "INSERT INTO product_variants (id,product_id,legacy_key,sku,sku_normalized,label,attributes,price_minor,compare_at_minor,image_url,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id, product._id, key, sku, sku, String(variant ? variant.label || signature : "Producto base").slice(0, 191),
        JSON.stringify(variant?.attributes || {}), minor(variant?.price ?? product.basePrice),
        minor(variant?.compareAtPrice ?? product.compareAtPrice), variant?.imageUrl || product.mainImageUrl || "", 1, now, now]
    );
  }
  await writeAudit(actorId, "inventory.sku.assigned", "product_variant", id, { productId: product._id, legacyKey: key, sku }, connection);
}

async function saveCatalogProduct(product, actorId) {
  return transaction(async (connection) => {
    if (product._id) {
      const [[current]] = await connection.execute("SELECT updated_at FROM products WHERE id=? FOR UPDATE", [product._id]);
      if (!current || new Date(current.updated_at).getTime() !== new Date(product.updatedAt).getTime()) {
        throw new Error("El producto cambió mientras lo editabas. Recarga su ficha.");
      }
      const lines = await pendingLines(connection, product, true);
      await product.save(connection);
      for (const line of lines) await assignLine(connection, line, actorId);
    } else {
      const created = { ...product, _id: randomBytes(12).toString("hex") };
      await Product.importMany([created], connection);
      for (const line of catalogLines(created)) await assignLine(connection, { ...line, product: created }, actorId);
    }
  });
}

async function activePlan(connection, lock = false) {
  const [rows] = await connection.execute(
    `SELECT id,name,stock,base_price,compare_at_price,main_image_url,payload FROM products WHERE active=1 ORDER BY id${lock ? " FOR UPDATE" : ""}`
  );
  const lines = [];
  for (const row of rows) {
    const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    const product = { ...payload, _id: row.id, name: row.name, stock: row.stock, basePrice: row.base_price, compareAtPrice: row.compare_at_price, mainImageUrl: row.main_image_url };
    lines.push(...await pendingLines(connection, product, lock));
  }
  const token = createHash("sha256").update(JSON.stringify(lines.map(line => [line.product._id, line.key, line.sku]))).digest("hex");
  return { lines, token };
}

async function applyActiveSkuPlan(token, actorId) {
  return transaction(async (connection) => {
    const plan = await activePlan(connection, true);
    if (plan.token !== token) throw new Error("El lote cambió. Revisa la vista previa actualizada.");
    for (const line of plan.lines) await assignLine(connection, line, actorId);
    return plan.lines.length;
  });
}

async function removeCatalogProduct(id) {
  return transaction(async (connection) => {
    const [[product]] = await connection.execute("SELECT id FROM products WHERE id=? FOR UPDATE", [id]);
    if (!product) return "missing";
    const [[reference]] = await connection.execute("SELECT id FROM product_variants WHERE product_id=? LIMIT 1 FOR UPDATE", [id]);
    if (reference) {
      await connection.execute("UPDATE products SET active=0,payload=JSON_SET(payload,'$.active',JSON_EXTRACT('false','$')),updated_at=UTC_TIMESTAMP(3) WHERE id=?", [id]);
      return "archived";
    }
    await connection.execute("DELETE FROM products WHERE id=?", [id]);
    return "deleted";
  });
}

module.exports = { saveCatalogProduct, activePlan, applyActiveSkuPlan, removeCatalogProduct };
