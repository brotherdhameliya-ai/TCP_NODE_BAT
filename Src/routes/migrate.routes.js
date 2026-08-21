/**
 * GET  /api/migrate?key=<MIGRATE_API_KEY>   ← browser-friendly
 * POST /api/migrate  (X-Migrate-Key: <key>) ← programmatic / curl
 *
 * Runs all database schema setup and migrations for the entire project:
 *   1. Executes root schema.sql  (camera_configs, tcp_logs, app_settings)
 *   2. Runs TCP-Email initSchema() (all TCP-Email tables + column migrations + seed data)
 *
 * Safe to call multiple times – every statement is idempotent (IF NOT EXISTS /
 * INFORMATION_SCHEMA column checks / INSERT IGNORE).
 *
 * Security: key is read from MIGRATE_API_KEY env var (default: "tcp_migrate_secret").
 *   GET  – pass as ?key= query parameter
 *   POST – pass as X-Migrate-Key request header
 */

const router = require("express").Router();
const path   = require("path");
const fs     = require("fs");
const mysql  = require("mysql2/promise");

// ── Helpers ────────────────────────────────────────────────────────────────

/** Build a fresh connection pool using the root .env values. */
function createPool() {
  return mysql.createPool({
    host:             process.env.DB_HOST     || "localhost",
    port:             Number(process.env.DB_PORT) || 3306,
    user:             process.env.DB_USER     || "root",
    password:         process.env.DB_PASSWORD || "",
    // Connect without a default DB so we can run CREATE DATABASE first
    multipleStatements: true,
    waitForConnections: true,
    connectionLimit:  5,
  });
}

/** Split a SQL file into individual statements, ignoring blank lines / comments. */
function splitStatements(sql) {
  const cleanSql = sql
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("--") || trimmed.startsWith("#")) {
        return "";
      }
      return line;
    })
    .join("\n");

  return cleanSql
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// ── Auth middleware ─────────────────────────────────────────────────────────

const MIGRATE_KEY = process.env.MIGRATE_API_KEY || "tcp_migrate_secret";

/**
 * Resolves the migration key from either:
 *   GET  – req.query.key
 *   POST – X-Migrate-Key header
 * Returns the key string or null if absent.
 */
function resolveKey(req) {
  return req.query.key || req.headers["x-migrate-key"] || null;
}

function requireMigrateKey(req, res, next) {
  const key = resolveKey(req);
  if (!key || key !== MIGRATE_KEY) {
    return res.status(401).json({
      success:             false,
      error:               "Missing or invalid migration key.",
      hint:                "GET ?key=<MIGRATE_API_KEY>  or  POST with X-Migrate-Key header.",
      default_credentials: { email: "superadmin@tcp.com", password: "Password123" },
    });
  }
  next();
}

// ── Step 1 – root schema.sql ───────────────────────────────────────────────

async function runRootSchemaSql(pool, log) {
  const sqlFile = path.resolve(__dirname, "../../schema.sql");
  const sql     = fs.readFileSync(sqlFile, "utf8");
  const stmts   = splitStatements(sql);

  // schema.sql starts with USE tcp_logs – we need a connection-level DB switch;
  // multipleStatements handles it but we execute one by one for cleaner logging.
  const conn = await pool.getConnection();
  try {
    for (const stmt of stmts) {
      await conn.query(stmt);
      // Extract first keyword + target name for the log line
      const brief = stmt.replace(/\s+/g, " ").substring(0, 80);
      log.push(`  ✓ ${brief}…`);
    }
  } finally {
    conn.release();
  }
}

// ── Step 2 – TCP-Email initSchema() ───────────────────────────────────────

/**
 * Inline re-implementation that reuses the shared DB pool instead of the
 * TCP-Email private pool, so we don't import across package boundaries and
 * avoid duplicate dotenv side-effects.  Logic is identical to
 * TCP-Email/src/models/schema.js – kept in sync intentionally.
 */
async function runTcpEmailSchema(pool, log) {
  const { hashPassword } = require("../../TCP-Email/src/utils/password");
  const dbName = process.env.DB_NAME || "tcp_logs";

  // Helper: add a column only if it does not already exist
  async function addColIfMissing(table, column, definition) {
    const [rows] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [dbName, table, column]
    );
    if (rows.length === 0) {
      await pool.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      log.push(`  ✓ ALTER TABLE ${table} ADD COLUMN ${column}`);
    } else {
      log.push(`  – Column ${table}.${column} already exists, skipped`);
    }
  }

  // Switch connection pool to use the target database
  await pool.query(`USE \`${dbName}\``);

  // ── Tables ──────────────────────────────────────────────────────────────

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS companies (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      name       VARCHAR(255) NOT NULL UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS companies");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      company_id INT NOT NULL,
      name       VARCHAR(255) NOT NULL,
      email      VARCHAR(255) NOT NULL UNIQUE,
      password   VARCHAR(255) NOT NULL,
      role       ENUM('Super Admin','Admin','User') NOT NULL DEFAULT 'User',
      active     TINYINT(1) DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS users");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS permissions (
      id   INT PRIMARY KEY AUTO_INCREMENT,
      code VARCHAR(100) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS permissions");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS user_permissions (
      id            INT PRIMARY KEY AUTO_INCREMENT,
      user_id       INT NOT NULL,
      permission_id INT NOT NULL,
      FOREIGN KEY (user_id)       REFERENCES users(id)       ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
      UNIQUE KEY unique_user_perm (user_id, permission_id)
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS user_permissions");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      company_id INT NULL,
      user_id    INT NULL,
      action     VARCHAR(255) NOT NULL,
      entity     VARCHAR(255) NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS audit_logs");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS email_schedules (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      time       VARCHAR(5) NOT NULL,
      active     TINYINT(1) DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS email_schedules");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS email_recipients (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      email      VARCHAR(255) NOT NULL UNIQUE,
      active     TINYINT(1) DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS email_recipients");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS smtp_settings (
      id         INT PRIMARY KEY AUTO_INCREMENT,
      host       VARCHAR(255) NOT NULL,
      port       INT NOT NULL DEFAULT 587,
      user       VARCHAR(255) NOT NULL,
      pass       VARCHAR(255) NOT NULL,
      from_name  VARCHAR(255) NOT NULL DEFAULT 'TCP Monitor',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS smtp_settings");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS email_logs (
      id            INT PRIMARY KEY AUTO_INCREMENT,
      sent_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
      record_count  INT DEFAULT 0,
      status        ENUM('success','failed') DEFAULT 'success',
      error_message TEXT NULL,
      date_from     DATE NULL,
      date_to       DATE NULL,
      action        VARCHAR(100) NULL,
      recipients    TEXT NULL
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS email_logs");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS system_notifications (
      id           INT PRIMARY KEY AUTO_INCREMENT,
      service_name VARCHAR(50)  NOT NULL,
      severity     ENUM('info','warning','error','critical') NOT NULL DEFAULT 'info',
      title        VARCHAR(255) NOT NULL DEFAULT '',
      message      TEXT         NOT NULL,
      is_read      TINYINT(1)   NOT NULL DEFAULT 0,
      created_at   DATETIME     DEFAULT CURRENT_TIMESTAMP
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS system_notifications");

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS tcp_messages (
      id           INT PRIMARY KEY AUTO_INCREMENT,
      received_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      message      TEXT,
      email_sent   TINYINT(1) DEFAULT 0,
      email_sent_at DATETIME NULL
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS tcp_messages");

  // ── Column migrations ────────────────────────────────────────────────────

  await addColIfMissing("tcp_messages",        "company_id",  "INT NOT NULL DEFAULT 1");
  await addColIfMissing("tcp_messages",        "port",        "SMALLINT UNSIGNED NULL");
  await addColIfMissing("tcp_messages",        "image",       "VARCHAR(500) NULL");
  await addColIfMissing("tcp_messages",        "folder_path", "VARCHAR(500) NULL");
  await addColIfMissing("tcp_messages",        "barcode",     "TEXT NULL COMMENT 'Barcode data parsed from TCP message after |, multiple values stored as |'");
  await addColIfMissing("email_logs",          "company_id",  "INT NOT NULL DEFAULT 1");
  await addColIfMissing("email_schedules",     "company_id",  "INT NOT NULL DEFAULT 1");
  await addColIfMissing("email_recipients",    "company_id",  "INT NOT NULL DEFAULT 1");
  await addColIfMissing("system_notifications","company_id",  "INT NOT NULL DEFAULT 1");
  await addColIfMissing("smtp_settings",       "company_id",  "INT NOT NULL DEFAULT 1");

  // Ensure user_tcp_configs is created during migration
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS user_tcp_configs (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      user_id    INT          NOT NULL,
      host       VARCHAR(45)  NOT NULL,
      port       SMALLINT UNSIGNED NOT NULL,
      is_active  TINYINT(1)   NOT NULL DEFAULT 1,
      created_at DATETIME     DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_host_port (user_id, host, port)
    )`);
  log.push("  ✓ CREATE TABLE IF NOT EXISTS user_tcp_configs");

  await addColIfMissing("user_tcp_configs", "folder_path", "VARCHAR(500) NULL");

  // ── Seed data ────────────────────────────────────────────────────────────

  // Default company
  const [companies] = await pool.query("SELECT id FROM companies LIMIT 1");
  let defaultCompanyId;
  if (companies.length === 0) {
    const [r] = await pool.execute("INSERT INTO companies (name) VALUES ('Default Company')");
    defaultCompanyId = r.insertId;
    log.push(`  ✓ Seeded default company (id=${defaultCompanyId})`);
  } else {
    defaultCompanyId = companies[0].id;
    log.push(`  – Default company already exists (id=${defaultCompanyId}), skipped`);
  }

  // Permissions
  const permList = [
    { code: "VIEW_DASHBOARD",    name: "View Dashboard" },
    { code: "VIEW_RECORDS",      name: "View Records" },
    { code: "SEND_EMAIL",        name: "Send Email" },
    { code: "VIEW_EMAIL_LOGS",   name: "View Email Logs" },
    { code: "MANAGE_RECIPIENTS", name: "Manage Recipients" },
    { code: "MANAGE_SCHEDULES",  name: "Manage Schedules" },
    { code: "VIEW_NOTIFICATIONS",name: "View Notifications" },
    { code: "MANAGE_SETTINGS",   name: "Manage Settings" },
    { code: "CREATE_USERS",      name: "Create Users" },
    { code: "EDIT_USERS",        name: "Edit Users" },
    { code: "DELETE_USERS",      name: "Delete Users" },
    { code: "MANAGE_TCP_CONFIG", name: "Manage TCP Config" },
  ];

  let newPerms = 0;
  for (const p of permList) {
    const [ex] = await pool.query("SELECT id FROM permissions WHERE code = ?", [p.code]);
    if (ex.length === 0) {
      await pool.execute("INSERT INTO permissions (code, name) VALUES (?, ?)", [p.code, p.name]);
      newPerms++;
    }
  }
  log.push(newPerms > 0
    ? `  ✓ Seeded ${newPerms} new permission(s)`
    : "  – All permissions already exist, skipped");

  // Super Admin user
  const [existingUsers] = await pool.query("SELECT id FROM users LIMIT 1");
  if (existingUsers.length === 0) {
    const hashed = hashPassword("Password123");
    const [r] = await pool.execute(
      `INSERT INTO users (company_id, name, email, password, role, active)
       VALUES (?, 'Super Admin', 'superadmin@tcp.com', ?, 'Super Admin', 1)`,
      [defaultCompanyId, hashed]
    );
    const superUserId = r.insertId;

    const [allPerms] = await pool.query("SELECT id FROM permissions");
    for (const p of allPerms) {
      await pool.execute(
        "INSERT IGNORE INTO user_permissions (user_id, permission_id) VALUES (?, ?)",
        [superUserId, p.id]
      );
    }
    log.push(`  ✓ Seeded Super Admin user (id=${superUserId}) with all permissions`);
  } else {
    log.push("  – Users already exist, Super Admin seed skipped");
  }
}

// ── Shared migration handler ───────────────────────────────────────────────

async function handleMigrate(req, res) {
  const log     = [];
  const pool    = createPool();
  const started = Date.now();

  const DEFAULT_CREDENTIALS = { email: "superadmin@tcp.com", password: "Password123" };

  try {
    // ── Phase 1: root schema.sql ─────────────────────────────────────────
    log.push("── Phase 1: root schema.sql ──");
    await runRootSchemaSql(pool, log);
    log.push("── Phase 1 complete ──");

    // ── Phase 2: TCP-Email schema + migrations + seeds ───────────────────
    log.push("── Phase 2: TCP-Email schema ──");
    await runTcpEmailSchema(pool, log);
    log.push("── Phase 2 complete ──");

    const elapsed = Date.now() - started;

    return res.status(200).json({
      success:             true,
      message:             "All migrations applied successfully.",
      elapsed_ms:          elapsed,
      log,
      default_credentials: DEFAULT_CREDENTIALS,
    });
  } catch (err) {
    const elapsed = Date.now() - started;
    console.error("[migrate] Error:", err);

    return res.status(500).json({
      success:             false,
      message:             "Migration failed. See error for details.",
      error:               err.message,
      elapsed_ms:          elapsed,
      log,
      default_credentials: DEFAULT_CREDENTIALS,
    });
  } finally {
    await pool.end().catch(() => {});
  }
}

// ── Routes ─────────────────────────────────────────────────────────────────

// Browser-friendly: GET /api/migrate?key=tcp_migrate_secret
router.get("/migrate", requireMigrateKey, handleMigrate);

// Programmatic: POST /api/migrate  +  X-Migrate-Key header
router.post("/migrate", requireMigrateKey, handleMigrate);

router.runRootSchemaSql = runRootSchemaSql;
router.runTcpEmailSchema = runTcpEmailSchema;
router.createPool = createPool;

module.exports = router;
