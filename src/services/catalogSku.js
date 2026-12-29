const { createHash, randomBytes } = require("node:crypto");
const { pool } = require("../config/db");
const Product = require("../models/Product");
const { writeAudit } = require("./adminAccess");
const { legacyVariantKey, normalizeSku, variantSignature } = require("./legacyInventory");

async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await connection.beginTransaction();
    await connection.query("SELECT next_number FROM catalog_sku_sequence WHERE id=1 FOR UPDATE");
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
    return { key, variant, signature, sku: legacy, oldGenerated: `GAT-${generated}` };
  });
}

function minor(value) {
  const amount = Math.round(Number(value || 0) * 100);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("El precio del producto no es válido.");
  return amount;
}

async function pendingLines(connection, product, lock = false, shorten = false) {
  const [rows] = await connection.execute(
    `SELECT id, legacy_key, sku FROM product_variants WHERE product_id=?${lock ? " FOR UPDATE" : ""}`,
    [product._id]
  );
  const mapped = new Map(rows.map(row => [row.legacy_key, row]));
  return catalogLines(product)
    .map(line => ({ ...line, row: mapped.get(line.key), product }))
    .filter(line => !line.row?.sku || (shorten && !line.sku && line.row.sku === line.oldGenerated));
}

async function numberLines(connection, lines) {
  if (!lines.some(line => !line.sku)) return null;
  const [[counter]] = await connection.query("SELECT next_number FROM catalog_sku_sequence WHERE id=1");
  const [used] = await connection.query("SELECT sku_normalized FROM product_variants WHERE sku_normalized LIKE 'GAT-%'");
  const occupied = new Set(used.map(row => row.sku_normalized));
  for (const line of lines) if (line.sku) occupied.add(line.sku);
  let nextNumber = Number(counter.next_number);
  for (const line of lines) {
    if (line.sku) continue;
    do {
      if (!Number.isSafeInteger(nextNumber + 1)) throw new Error("Se agotó la secuencia de SKU.");
      line.sku = `GAT-${String(nextNumber++).padStart(4, "0")}`;
    } while (occupied.has(line.sku));
  }
  return nextNumber;
}

async function saveAssignments(connection, lines, actorId, nextNumber) {
  for (const line of lines) await assignLine(connection, line, actorId);
  if (nextNumber != null) await connection.execute("UPDATE catalog_sku_sequence SET next_number=? WHERE id=1", [nextNumber]);
}

async function assignLine(connection, line, actorId) {
  const { product, variant, key, row, signature, sku } = line;
  const id = row?.id || randomBytes(12).toString("hex");
  const now = new Date();
  if (row) {
    const [result] = await connection.execute("UPDATE product_variants SET sku=?,sku_normalized=?,updated_at=? WHERE id=? AND sku <=> ?",
      [sku, sku, now, id, row.sku]);
    if (result.affectedRows !== 1) throw new Error("Un SKU cambió mientras se aplicaban las asignaciones.");
  } else {
    await connection.execute(
      "INSERT INTO product_variants (id,product_id,legacy_key,sku,sku_normalized,label,attributes,price_minor,compare_at_minor,image_url,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [id, product._id, key, sku, sku, String(variant ? variant.label || signature : "Producto base").slice(0, 191),
        JSON.stringify(variant?.attributes || {}), minor(variant?.price ?? product.basePrice),
        minor(variant?.compareAtPrice ?? product.compareAtPrice), variant?.imageUrl || product.mainImageUrl || "", 1, now, now]
    );
  }
  await writeAudit(actorId, row?.sku ? "inventory.sku.shortened" : "inventory.sku.assigned", "product_variant", id,
    { productId: product._id, legacyKey: key, previousSku: row?.sku ?? null, sku }, connection);
}

async function saveCatalogProduct(product, actorId) {
  return transaction(async (connection) => {
    let lines;
    if (product._id) {
      const [[current]] = await connection.execute("SELECT updated_at FROM products WHERE id=? FOR UPDATE", [product._id]);
      if (!current || new Date(current.updated_at).getTime() !== new Date(product.updatedAt).getTime()) {
        throw new Error("El producto cambió mientras lo editabas. Recarga su ficha.");
      }
      lines = await pendingLines(connection, product, true);
      await product.save(connection);
    } else {
      const created = { ...product, _id: randomBytes(12).toString("hex") };
      await Product.importMany([created], connection);
      lines = catalogLines(created).map(line => ({ ...line, product: created }));
    }
    await saveAssignments(connection, lines, actorId, await numberLines(connection, lines));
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
    lines.push(...await pendingLines(connection, product, lock, true));
  }
  lines.sort((a, b) => a.product.name.localeCompare(b.product.name, "es-DO") || a.product._id.localeCompare(b.product._id));
  const nextNumber = await numberLines(connection, lines);
  const token = createHash("sha256").update(JSON.stringify(lines.map(line => [line.product._id, line.key, line.row?.sku, line.sku]))).digest("hex");
  return { lines, token, nextNumber };
}

async function applyActiveSkuPlan(token, actorId) {
  return transaction(async (connection) => {
    const plan = await activePlan(connection, true);
    if (plan.token !== token) throw new Error("El lote cambió. Revisa la vista previa actualizada.");
    await saveAssignments(connection, plan.lines, actorId, plan.nextNumber);
    return plan.lines.length;
  });
}

async function deleteProductWithConnection(connection, id, { permanent = false } = {}) {
  const [[product]] = await connection.execute("SELECT id FROM products WHERE id=? FOR UPDATE", [id]);
  if (!product) return "missing";
  if (!permanent) {
    const [[reference]] = await connection.execute("SELECT id FROM product_variants WHERE product_id=? LIMIT 1 FOR UPDATE", [id]);
    if (reference) {
      await connection.execute("UPDATE products SET active=0,payload=JSON_SET(payload,'$.active',JSON_EXTRACT('false','$')),updated_at=UTC_TIMESTAMP(3) WHERE id=?", [id]);
      return "archived";
    }
    await connection.execute("DELETE FROM products WHERE id=?", [id]);
    return "deleted";
  }

  const [variantRows] = await connection.execute("SELECT id FROM product_variants WHERE product_id=? FOR UPDATE", [id]);
  const variantIds = Array.isArray(variantRows) ? variantRows.map((row) => row.id).filter(Boolean) : [];
  if (variantIds.length > 0) {
    const placeholders = variantIds.map(() => "?").join(",");
    await connection.execute(`DELETE FROM inventory_ledger WHERE variant_id IN (${placeholders})`, variantIds);
    await connection.execute(`DELETE FROM inventory_reservation_lines WHERE variant_id IN (${placeholders})`, variantIds);
    await connection.execute(`DELETE FROM inventory_balances WHERE variant_id IN (${placeholders})`, variantIds);
    await connection.execute("DELETE FROM product_variants WHERE product_id=?", [id]);
  }
  await connection.execute("DELETE FROM reviews WHERE product_id=?", [id]);
  await connection.execute("DELETE FROM inventory_movements WHERE product_id=?", [id]);
  await connection.execute("DELETE FROM products WHERE id=?", [id]);
  return "deleted";
}

async function removeCatalogProduct(id, options = {}) {
  return transaction((connection) => deleteProductWithConnection(connection, id, options));
}

module.exports = { saveCatalogProduct, activePlan, applyActiveSkuPlan, removeCatalogProduct, deleteProductWithConnection };
