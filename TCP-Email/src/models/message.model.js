const db = require("../config/db");

// ── Helper ─────────────────────────────────────────────
// shouldFilter: returns true when company_id filter must be applied
// Super Admin with no companyId override → no filter (sees all)
// Super Admin with companyId override → filtered to that company
// Admin / User → always filtered to their company
function shouldFilter(isSuperAdmin, companyId) {
  if (isSuperAdmin && !companyId) return false; // Super Admin sees all
  return true; // everyone else is filtered
}

// ── Unsent Records ─────────────────────────────────────
async function getUnsentRecords(companyId) {
  const [rows] = await db.execute(
    "SELECT id, received_at, message, port, image, folder_path, barcode FROM tcp_messages WHERE email_sent = 0 AND company_id = ? ORDER BY received_at ASC",
    [companyId]
  );
  return rows;
}

// ── Mark as Sent ───────────────────────────────────────
async function markAsSent(ids) {
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  await db.execute(
    `UPDATE tcp_messages SET email_sent = 1, email_sent_at = NOW() WHERE id IN (${placeholders})`,
    ids
  );
}

// ── Stats ──────────────────────────────────────────────
// BUG FIX: each query must have its own independent params array
async function getStats(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const cid = companyId || 1;

  if (filter) {
    const [[total]]   = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE company_id = ?", [cid]);
    const [[sent]]    = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE email_sent = 1 AND company_id = ?", [cid]);
    const [[pending]] = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE email_sent = 0 AND company_id = ?", [cid]);
    const [[today]]   = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE DATE(received_at) = CURDATE() AND company_id = ?", [cid]);
    return { total: total.count, sent: sent.count, pending: pending.count, today: today.count };
  } else {
    // Super Admin — no filter
    const [[total]]   = await db.execute("SELECT COUNT(*) as count FROM tcp_messages");
    const [[sent]]    = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE email_sent = 1");
    const [[pending]] = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE email_sent = 0");
    const [[today]]   = await db.execute("SELECT COUNT(*) as count FROM tcp_messages WHERE DATE(received_at) = CURDATE()");
    return { total: total.count, sent: sent.count, pending: pending.count, today: today.count };
  }
}

// ── Pending Paginated ──────────────────────────────────
// BUG FIX: build WHERE conditions and params in the correct order
async function getPendingPaginated({ page = 1, limit = 20, search = "" }, companyId, isSuperAdmin = false) {
  const offset = (page - 1) * limit;
  const filter = shouldFilter(isSuperAdmin, companyId);

  const where = ["email_sent = 0"];
  const params = [];

  // 1. Company filter FIRST
  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  // 2. Search filter SECOND (so param order matches placeholders)
  if (search) {
    where.push("(message LIKE ? OR CAST(id AS CHAR) LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }

  const whereClause = `WHERE ${where.join(" AND ")}`;

  const [rows] = await db.execute(
    `SELECT id, received_at, message, port, image, folder_path, barcode FROM tcp_messages ${whereClause} ORDER BY received_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const [[{ count }]] = await db.execute(
    `SELECT COUNT(*) as count FROM tcp_messages ${whereClause}`,
    params
  );

  return { rows, total: count, page, limit };
}

// ── Time Range Helper ──────────────────────────────────
const TIME_RANGE_SQL = {
  "1h":  "received_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)",
  "6h":  "received_at >= DATE_SUB(NOW(), INTERVAL 6 HOUR)",
  "24h": "received_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)",
  "7d":  "received_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)",
  "30d": "received_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)",
};

// ── Records (paginated, filterable) ───────────────────
async function getRecords({ page = 1, limit = 20, emailStatus = "all", timeRange = "all", search = "" }, companyId, isSuperAdmin = false) {
  const offset = (page - 1) * limit;
  const filter = shouldFilter(isSuperAdmin, companyId);

  const where = [];
  const params = [];

  // 1. Company filter — always first
  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  // 2. Status filter
  if (emailStatus === "sent")    where.push("email_sent = 1");
  if (emailStatus === "pending") where.push("email_sent = 0");

  // 3. Time range filter (no params, inline SQL)
  if (TIME_RANGE_SQL[timeRange]) where.push(TIME_RANGE_SQL[timeRange]);

  // 4. Search filter — always last (adds 2 params)
  if (search) {
    where.push("(message LIKE ? OR CAST(id AS CHAR) LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }

  const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const [rows] = await db.query(
    `SELECT id, received_at, message, port, image, folder_path, barcode, email_sent, email_sent_at FROM tcp_messages ${whereClause} ORDER BY received_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const [[{ count }]] = await db.query(
    `SELECT COUNT(*) as count FROM tcp_messages ${whereClause}`,
    params
  );

  return { records: rows, total: Number(count), page, pages: Math.ceil(count / limit) };
}

// ── Recent Records ─────────────────────────────────────
async function getRecentRecords(limit = 20, companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);

  if (filter) {
    const [rows] = await db.execute(
      "SELECT id, received_at, message, port, image, folder_path, barcode, email_sent FROM tcp_messages WHERE company_id = ? ORDER BY received_at DESC LIMIT ?",
      [companyId || 1, limit]
    );
    return rows;
  }

  // Super Admin — no filter
  const [rows] = await db.execute(
    "SELECT id, received_at, message, port, image, folder_path, barcode, email_sent FROM tcp_messages ORDER BY received_at DESC LIMIT ?",
    [limit]
  );
  return rows;
}

// ── Records By IDs (for manual send) ──────────────────
async function getRecordsByIds(ids, companyId = null, isSuperAdmin = true) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  const filter = shouldFilter(isSuperAdmin, companyId);

  if (filter && companyId) {
    const [rows] = await db.query(
      `SELECT id, received_at, message, port, image, folder_path, barcode, email_sent, email_sent_at FROM tcp_messages WHERE id IN (${placeholders}) AND company_id = ? ORDER BY received_at DESC`,
      [...ids, companyId]
    );
    return rows;
  }

  // Super Admin — return all matching IDs
  const [rows] = await db.query(
    `SELECT id, received_at, message, port, image, folder_path, barcode, email_sent, email_sent_at FROM tcp_messages WHERE id IN (${placeholders}) ORDER BY received_at DESC`,
    ids
  );
  return rows;
}

// ── Records By Filter (for filtered send) ─────────────
async function getRecordsByFilter({ emailStatus = "all", timeRange = "all", search = "" }, companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);

  const where = [];
  const params = [];

  // 1. Company filter — always first
  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  if (emailStatus === "sent")    where.push("email_sent = 1");
  if (emailStatus === "pending") where.push("email_sent = 0");
  if (TIME_RANGE_SQL[timeRange]) where.push(TIME_RANGE_SQL[timeRange]);

  if (search) {
    where.push("(message LIKE ? OR CAST(id AS CHAR) LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }

  const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT id, received_at, message, port, image, folder_path, barcode, email_sent, email_sent_at FROM tcp_messages ${whereClause} ORDER BY received_at DESC`,
    params
  );
  return rows;
}

module.exports = {
  getUnsentRecords,
  markAsSent,
  getStats,
  getPendingPaginated,
  getRecords,
  getRecentRecords,
  getRecordsByIds,
  getRecordsByFilter,
};
