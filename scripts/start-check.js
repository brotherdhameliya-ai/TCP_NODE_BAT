const path = require("path");
const fs = require("fs");

const rootDir = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(rootDir, ".env") });

const mysql = require("mysql2/promise");

const DB_HOST = process.env.DB_HOST || "localhost";
const DB_PORT = Number(process.env.DB_PORT) || 3306;
const DB_USER = process.env.DB_USER || "root";
const DB_PASSWORD = process.env.DB_PASSWORD || "";
const DB_NAME = process.env.DB_NAME || "tcp_logs";

const requiredTables = [
  "camera_configs",
  "tcp_logs",
  "app_settings",
  "companies",
  "users",
  "permissions",
  "user_permissions",
  "audit_logs",
  "email_schedules",
  "email_recipients",
  "smtp_settings",
  "email_logs",
  "system_notifications",
  "tcp_messages",
  "user_tcp_configs"
];

async function run() {
  console.log("============================================================");
  console.log("             PRE-START PRODUCTION VALIDATION                ");
  console.log("============================================================");

  // 1. Check .env exists
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) {
    console.error("[ERROR] .env file is missing in root directory!");
    console.error("Please create a .env file or run setup.bat.");
    process.exit(1);
  }
  console.log("✓ Environment file (.env) found.");

  let pool;
  try {
    // 2. Check MySQL connection
    pool = mysql.createPool({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      database: DB_NAME,
      waitForConnections: true,
      connectionLimit: 1,
    });
    // Test connection
    await pool.query("SELECT 1");
    console.log("✓ Connected to MySQL server and verified database.");
  } catch (err) {
    console.error("[ERROR] Failed to connect to database!");
    console.error(`Details: ${err.message}`);
    console.error("Please verify that MySQL is running and DB configuration is correct.");
    process.exit(1);
  }

  // 3. Verify all tables exist
  let missingTables = [];
  try {
    const [rows] = await pool.query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ?`,
      [DB_NAME]
    );
    const existingTables = rows.map(r => r.TABLE_NAME.toLowerCase());
    requiredTables.forEach(t => {
      if (!existingTables.includes(t.toLowerCase())) {
        missingTables.push(t);
      }
    });
  } catch (err) {
    console.error("[ERROR] Failed to query information schema for tables.");
    console.error(`Details: ${err.message}`);
    await pool.end().catch(() => {});
    process.exit(1);
  }

  await pool.end().catch(() => {});

  if (missingTables.length > 0) {
    console.error("[ERROR] Validation failed. The database is missing required tables:");
    missingTables.forEach(t => console.error(`  - ${t}`));
    console.error("\nPlease run setup.bat to install dependencies and run migrations first.");
    process.exit(1);
  }

  console.log("✓ All 15 required tables verified successfully.");
  console.log("✓ Database is fully migrated and ready.");
  console.log("============================================================");
  console.log("               PRODUCTION READY TO START                    ");
  console.log("============================================================");
  process.exit(0);
}

run().catch(err => {
  console.error("Unhandled error during startup check:", err);
  process.exit(1);
});
