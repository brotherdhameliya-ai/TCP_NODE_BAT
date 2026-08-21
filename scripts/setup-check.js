const path = require("path");
const fs = require("fs");
const http = require("http");
const { spawn } = require("child_process");

// 1. Load dotenv
const rootDir = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(rootDir, ".env") });

const mysql = require("mysql2/promise");
const migrateRouter = require("../Src/routes/migrate.routes");

const API_PORT = Number(process.env.API_PORT) || 4000;
const EMAIL_PORT = Number(process.env.EMAIL_PORT) || 4001;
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

// Helper to make HTTP requests
function makeRequest(url, method = "GET", body = null) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname + parsedUrl.search,
      method: method,
      headers: {
        "Content-Type": "application/json",
      }
    };
    if (body) {
      options.headers["Content-Length"] = Buffer.byteLength(JSON.stringify(body));
    }
    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        resolve({ statusCode: res.statusCode, body: data });
      });
    });
    req.on("error", (err) => reject(err));
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

// Helper to check if a port is open
function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = new (require("net").Socket)();
    socket.setTimeout(500);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, "localhost");
  });
}

async function run() {
  console.log("============================================================");
  console.log("               SYSTEM HEALTH & MIGRATION CHECK              ");
  console.log("============================================================");
  console.log(`[Config] DB Host: ${DB_HOST}:${DB_PORT}`);
  console.log(`[Config] DB User: ${DB_USER}`);
  console.log(`[Config] DB Name: ${DB_NAME}`);
  console.log(`[Config] API Port: ${API_PORT}`);
  console.log(`[Config] Email Port: ${EMAIL_PORT}`);
  console.log("------------------------------------------------------------");

  let pool;
  try {
    console.log("1. Checking MySQL Connection...");
    pool = mysql.createPool({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      multipleStatements: true,
      waitForConnections: true,
      connectionLimit: 2,
    });
    // Test basic query
    await pool.query("SELECT 1");
    console.log("   ✓ Connected to MySQL server successfully.");
  } catch (err) {
    console.error("   [ERROR] Failed to connect to MySQL server.");
    console.error(`   Details: ${err.message}`);
    console.error("   Please ensure MySQL is running and details in .env are correct.");
    process.exit(1);
  }

  try {
    console.log(`2. Checking Database '${DB_NAME}'...`);
    const [databases] = await pool.query("SHOW DATABASES LIKE ?", [DB_NAME]);
    if (databases.length === 0) {
      console.log(`   * Database '${DB_NAME}' does not exist. Creating it...`);
      await pool.query(`CREATE DATABASE \`${DB_NAME}\``);
      console.log("   ✓ Database created.");
    } else {
      console.log(`   ✓ Database '${DB_NAME}' exists.`);
    }
  } catch (err) {
    console.error("   [ERROR] Failed to check or create database.");
    console.error(`   Details: ${err.message}`);
    process.exit(1);
  }

  // Close server level pool and connect to the target database pool
  await pool.end().catch(() => {});
  pool = mysql.createPool({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    multipleStatements: true,
    waitForConnections: true,
    connectionLimit: 2,
  });

  console.log("3. Running Migrations...");
  const migrationLogs = [];
  try {
    // Phase 1: root schema.sql
    console.log("   Running Phase 1 (schema.sql)...");
    await migrateRouter.runRootSchemaSql(pool, migrationLogs);
    
    // Phase 2: email schema and permissions / user seeding
    console.log("   Running Phase 2 (TCP-Email schema + seeds)...");
    await migrateRouter.runTcpEmailSchema(pool, migrationLogs);

    console.log("   Migration Logs:");
    migrationLogs.forEach(l => console.log(`     ${l}`));
    console.log("   ✓ Migrations completed successfully.");
  } catch (err) {
    console.error("   [ERROR] Migration failed.");
    console.error(`   Details: ${err.message}`);
    migrationLogs.forEach(l => console.error(`     ${l}`));
    process.exit(1);
  }

  console.log("4. Verifying Required Database Tables...");
  let missingTablesCount = 0;
  try {
    const [rows] = await pool.query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ?`,
      [DB_NAME]
    );
    const existingTables = rows.map(r => r.TABLE_NAME.toLowerCase());
    requiredTables.forEach(t => {
      if (existingTables.includes(t.toLowerCase())) {
        console.log(`   ✓ Table [${t}] exists`);
      } else {
        console.error(`   [MISSING] Table [${t}]`);
        missingTablesCount++;
      }
    });

    if (missingTablesCount > 0) {
      console.error(`   [ERROR] ${missingTablesCount} required table(s) are missing!`);
      process.exit(1);
    } else {
      console.log("   ✓ All 15 required tables verified successfully.");
    }
  } catch (err) {
    console.error("   [ERROR] Failed to verify tables.");
    console.error(`   Details: ${err.message}`);
    process.exit(1);
  }

  console.log("5. Running Database Health Checks...");
  try {
    const [[userCountRow]] = await pool.query("SELECT COUNT(*) as count FROM users");
    const [[companyCountRow]] = await pool.query("SELECT COUNT(*) as count FROM companies");
    const [[permCountRow]] = await pool.query("SELECT COUNT(*) as count FROM permissions");
    
    console.log(`   ✓ Companies seeded: ${companyCountRow.count}`);
    console.log(`   ✓ Permissions seeded: ${permCountRow.count}`);
    console.log(`   ✓ Users in database: ${userCountRow.count}`);

    if (userCountRow.count === 0) {
      console.error("   [WARNING] No users found in database!");
    } else {
      const [superAdmin] = await pool.query("SELECT email, role FROM users WHERE role = 'Super Admin' LIMIT 1");
      if (superAdmin.length > 0) {
        console.log(`   ✓ Default Super Admin account exists: ${superAdmin[0].email}`);
      } else {
        console.warn("   [WARNING] Super Admin account not found!");
      }
    }
  } catch (err) {
    console.error("   [ERROR] DB health check queries failed.");
    console.error(`   Details: ${err.message}`);
    process.exit(1);
  }

  await pool.end().catch(() => {});

  console.log("6. Verifying API Routes (Starting Temporary Test Servers)...");
  
  // Verify ports are not already in use before starting
  if (await isPortOpen(API_PORT)) {
    console.error(`   [ERROR] Port ${API_PORT} (API_PORT) is already in use. Cannot run route tests.`);
    process.exit(1);
  }
  if (await isPortOpen(EMAIL_PORT)) {
    console.error(`   [ERROR] Port ${EMAIL_PORT} (EMAIL_PORT) is already in use. Cannot run route tests.`);
    process.exit(1);
  }

  // Spawn Main API Server
  console.log("   Spawning Main API Server...");
  const apiProc = spawn("node", ["app.js"], { cwd: rootDir, env: { ...process.env } });
  
  // Spawn Email API Server
  console.log("   Spawning TCP-Email Server...");
  const emailProc = spawn("node", ["src/app.js"], { cwd: path.join(rootDir, "TCP-Email"), env: { ...process.env } });

  // Handle process exits
  let processError = false;
  apiProc.on("error", (err) => {
    console.error(`   [ERROR] Main API crashed: ${err.message}`);
    processError = true;
  });
  emailProc.on("error", (err) => {
    console.error(`   [ERROR] TCP-Email crashed: ${err.message}`);
    processError = true;
  });

  // Wait for servers to start
  console.log("   Waiting for servers to start...");
  let apiStarted = false;
  let emailStarted = false;
  for (let i = 0; i < 40; i++) {
    if (!apiStarted) apiStarted = await isPortOpen(API_PORT);
    if (!emailStarted) emailStarted = await isPortOpen(EMAIL_PORT);
    if (apiStarted && emailStarted) break;
    if (processError) break;
    await new Promise(r => setTimeout(r, 500));
  }

  if (!apiStarted || !emailStarted) {
    console.error(`   [ERROR] Temporary test servers failed to start.`);
    console.error(`   API Server running status on ${API_PORT}: ${apiStarted}`);
    console.error(`   Email Server running status on ${EMAIL_PORT}: ${emailStarted}`);
    apiProc.kill();
    emailProc.kill();
    process.exit(1);
  }

  console.log("   ✓ Servers started. Querying 52 API routes...");

  const mainRoutes = [
    { method: "GET", path: "/api/cameras" },
    { method: "POST", path: "/api/cameras", body: {} },
    { method: "PUT", path: "/api/cameras/1", body: {} },
    { method: "DELETE", path: "/api/cameras/1" },
    { method: "GET", path: "/api/logs" },
    { method: "GET", path: "/api/statuses" },
    { method: "GET", path: "/api/tcp-image" },
    { method: "GET", path: "/api/migrate" },
    { method: "POST", path: "/api/migrate" },
    { method: "GET", path: "/api/tcp-client-config" },
    { method: "PUT", path: "/api/tcp-client-config" },
    { method: "POST", path: "/api/tcp-client-config/disconnect" },
    { method: "POST", path: "/api/tcp-client-config/reconnect" },
  ];

  const emailRoutes = [
    { method: "POST", path: "/api/auth/login", body: {} },
    { method: "GET", path: "/api/auth/me" },
    { method: "GET", path: "/api/companies" },
    { method: "POST", path: "/api/companies", body: {} },
    { method: "GET", path: "/api/users" },
    { method: "POST", path: "/api/users", body: {} },
    { method: "PUT", path: "/api/users/1", body: {} },
    { method: "DELETE", path: "/api/users/1" },
    { method: "GET", path: "/api/users/1/permissions" },
    { method: "PUT", path: "/api/users/1/permissions", body: {} },
    { method: "GET", path: "/api/schedules" },
    { method: "POST", path: "/api/schedules", body: {} },
    { method: "PUT", path: "/api/schedules/1", body: {} },
    { method: "DELETE", path: "/api/schedules/1" },
    { method: "GET", path: "/api/emails" },
    { method: "POST", path: "/api/emails", body: {} },
    { method: "PUT", path: "/api/emails/1", body: {} },
    { method: "DELETE", path: "/api/emails/1" },
    { method: "GET", path: "/api/email-logs" },
    { method: "POST", path: "/api/email-logs/send-now" },
    { method: "GET", path: "/api/dashboard/stats" },
    { method: "GET", path: "/api/dashboard/enhanced-stats" },
    { method: "GET", path: "/api/dashboard/charts/messages-trend" },
    { method: "GET", path: "/api/dashboard/charts/email-status" },
    { method: "GET", path: "/api/dashboard/charts/daily-records" },
    { method: "GET", path: "/api/dashboard/charts/email-history" },
    { method: "GET", path: "/api/dashboard/charts/busy-hours" },
    { method: "GET", path: "/api/messages/pending" },
    { method: "GET", path: "/api/records" },
    { method: "GET", path: "/api/records/recent" },
    { method: "POST", path: "/api/records/send-selected", body: {} },
    { method: "POST", path: "/api/records/send-filtered", body: {} },
    { method: "GET", path: "/api/settings/smtp" },
    { method: "PUT", path: "/api/settings/smtp", body: {} },
    { method: "POST", path: "/api/settings/test-email", body: {} },
    { method: "GET", path: "/api/notifications" },
    { method: "GET", path: "/api/notifications/unread-count" },
    { method: "PUT", path: "/api/notifications/read-all" },
    { method: "PUT", path: "/api/notifications/1/read" },
  ];

  let routeFailures = 0;

  async function testRouteList(routes, port, serverName) {
    for (const r of routes) {
      try {
        const res = await makeRequest(`http://localhost:${port}${r.path}`, r.method, r.body);
        // A route is verified as "registered and handled" if it does not return 404.
        // It can return 200, 400, 401, 403, 405, 409 etc. which all indicate the route exists and is configured.
        if (res.statusCode === 404 && res.body.includes(`Cannot ${r.method}`)) {
          console.error(`     [ROUTE FAIL] [${serverName}] ${r.method} ${r.path} -> Route is not registered (Returned Express 404)`);
          routeFailures++;
        } else {
          console.log(`     ✓ [${serverName}] ${r.method} ${r.path} -> HTTP ${res.statusCode}`);
        }
      } catch (err) {
        console.error(`     [ROUTE FAIL] [${serverName}] ${r.method} ${r.path} -> Request Error: ${err.message}`);
        routeFailures++;
      }
    }
  }

  console.log("   Testing Main API Server Routes:");
  await testRouteList(mainRoutes, API_PORT, "Main API");
  
  console.log("   Testing TCP-Email Server Routes:");
  await testRouteList(emailRoutes, EMAIL_PORT, "Email API");

  // Shutdown servers
  console.log("   Shutting down temporary test servers...");
  apiProc.kill("SIGINT");
  emailProc.kill("SIGINT");

  console.log("------------------------------------------------------------");
  if (routeFailures > 0) {
    console.error(`[ERROR] Route verification finished with ${routeFailures} route failure(s).`);
    process.exit(1);
  } else {
    console.log("✓ Route verification completed successfully. All routes are registered and active.");
    console.log("============================================================");
    console.log("              ALL CHECKS & VERIFICATION PASSED              ");
    console.log("============================================================");
    process.exit(0);
  }
}

run().catch(err => {
  console.error("Unhandled exception in verification script:", err);
  process.exit(1);
});
