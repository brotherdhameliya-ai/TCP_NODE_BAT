const db = require("../config/db");

// ── Helper ─────────────────────────────────────────────
// Super Admin with no companyId → no filter (sees all data)
// Everyone else → filtered by their company_id
function shouldFilter(isSuperAdmin, companyId) {
  if (isSuperAdmin && !companyId) return false;
  return true;
}

// ── Messages Trend (last 24h) ──────────────────────────
async function getMessagesTrend(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const where = ["received_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)"];
  const params = [];

  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  const [rows] = await db.execute(`
    SELECT
      DATE_FORMAT(received_at, '%H:00') AS hour,
      HOUR(received_at)                 AS hour_num,
      COUNT(*)                          AS count
    FROM tcp_messages
    WHERE ${where.join(" AND ")}
    GROUP BY HOUR(received_at), DATE_FORMAT(received_at, '%H:00')
    ORDER BY hour_num ASC
  `, params);

  return rows.map(r => ({ hour: r.hour, count: Number(r.count) }));
}

// ── Email Status Distribution ──────────────────────────
async function getEmailStatusDistribution(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const whereClause = filter ? "WHERE company_id = ?" : "";
  const params = filter ? [companyId || 1] : [];

  const [rows] = await db.execute(`
    SELECT
      SUM(CASE WHEN email_sent = 1 THEN 1 ELSE 0 END) AS sent,
      SUM(CASE WHEN email_sent = 0 THEN 1 ELSE 0 END) AS pending
    FROM tcp_messages
    ${whereClause}
  `, params);

  const r = rows[0] || {};
  return [
    { name: "Sent",    value: Number(r.sent    ?? 0) },
    { name: "Pending", value: Number(r.pending ?? 0) },
  ];
}

// ── Daily Records (last 30 days) ───────────────────────
async function getDailyRecords(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const where = ["received_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"];
  const params = [];

  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  const [rows] = await db.execute(`
    SELECT
      DATE(received_at)                    AS date,
      DATE_FORMAT(received_at, '%d %b')    AS label,
      COUNT(*)                             AS count
    FROM tcp_messages
    WHERE ${where.join(" AND ")}
    GROUP BY DATE(received_at)
    ORDER BY DATE(received_at) ASC
  `, params);

  return rows.map(r => ({ date: r.label, count: Number(r.count) }));
}

// ── Email History (last 30 days) ───────────────────────
async function getEmailHistory(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const where = ["status = 'success'", "sent_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"];
  const params = [];

  if (filter) {
    where.push("company_id = ?");
    params.push(companyId || 1);
  }

  const [rows] = await db.execute(`
    SELECT
      DATE(sent_at)                     AS date,
      DATE_FORMAT(sent_at, '%d %b')     AS label,
      COUNT(*)                          AS emails,
      SUM(record_count)                 AS records_sent
    FROM email_logs
    WHERE ${where.join(" AND ")}
    GROUP BY DATE(sent_at)
    ORDER BY DATE(sent_at) ASC
  `, params);

  return rows.map(r => ({ date: r.label, emails: Number(r.emails), records: Number(r.records_sent ?? 0) }));
}

// ── Busy Hours ─────────────────────────────────────────
async function getBusyHours(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const whereClause = filter ? "WHERE company_id = ?" : "";
  const params = filter ? [companyId || 1] : [];

  const [rows] = await db.execute(`
    SELECT
      DATE_FORMAT(received_at, '%H:00') AS hour,
      HOUR(received_at)                 AS hour_num,
      COUNT(*)                          AS count
    FROM tcp_messages
    ${whereClause}
    GROUP BY HOUR(received_at), DATE_FORMAT(received_at, '%H:00')
    ORDER BY count DESC
    LIMIT 12
  `, params);

  return rows.map(r => ({ hour: r.hour, count: Number(r.count) }));
}

// ── Enhanced Stats ─────────────────────────────────────
// BUG FIX: each sub-query must use its OWN independent params array.
// Sharing a single params array across multiple db.execute() calls was
// causing MySQL2 to receive too many / too few bindings per query.
async function getEnhancedStats(companyId, isSuperAdmin = false) {
  const filter = shouldFilter(isSuperAdmin, companyId);
  const cid = companyId || 1;

  let base, emailsToday, activeScheds, totalEmails;

  if (filter) {
    // Each query gets its own isolated params array
    [[base]]        = await db.execute(
      `SELECT COUNT(*) AS total, SUM(email_sent=1) AS sent, SUM(email_sent=0) AS pending, SUM(DATE(received_at)=CURDATE()) AS today
       FROM tcp_messages WHERE company_id = ?`,
      [cid]
    );
    [[emailsToday]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_logs WHERE DATE(sent_at) = CURDATE() AND status = 'success' AND company_id = ?`,
      [cid]
    );
    [[activeScheds]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_schedules WHERE active = 1 AND company_id = ?`,
      [cid]
    );
    [[totalEmails]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_logs WHERE status = 'success' AND company_id = ?`,
      [cid]
    );
  } else {
    // Super Admin — no filter
    [[base]]        = await db.execute(
      `SELECT COUNT(*) AS total, SUM(email_sent=1) AS sent, SUM(email_sent=0) AS pending, SUM(DATE(received_at)=CURDATE()) AS today
       FROM tcp_messages`
    );
    [[emailsToday]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_logs WHERE DATE(sent_at) = CURDATE() AND status = 'success'`
    );
    [[activeScheds]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_schedules WHERE active = 1`
    );
    [[totalEmails]] = await db.execute(
      `SELECT COUNT(*) AS count FROM email_logs WHERE status = 'success'`
    );
  }

  return {
    total:           Number(base.total          ?? 0),
    sent:            Number(base.sent           ?? 0),
    pending:         Number(base.pending        ?? 0),
    today:           Number(base.today          ?? 0),
    emailsToday:     Number(emailsToday.count   ?? 0),
    activeSchedules: Number(activeScheds.count  ?? 0),
    emailSuccess:    Number(totalEmails.count   ?? 0),
    pendingEmails:   Number(base.pending        ?? 0),
  };
}

module.exports = {
  getMessagesTrend,
  getEmailStatusDistribution,
  getDailyRecords,
  getEmailHistory,
  getBusyHours,
  getEnhancedStats,
};
