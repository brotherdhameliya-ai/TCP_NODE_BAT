const db = require("../config/db");
const { hashPassword } = require("../utils/password");

async function initSchema() {
  const dbName = process.env.DB_NAME || "tcp_logs";

  // 1. Fetch all existing tables in the database to avoid redundant queries
  const [existingTables] = await db.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ?`,
    [dbName]
  );
  const tableSet = new Set(existingTables.map(r => r.TABLE_NAME.toLowerCase()));

  // 2. Fetch all existing columns in the database
  const [existingColumns] = await db.query(
    `SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ?`,
    [dbName]
  );
  const colSet = new Set(existingColumns.map(r => `${r.TABLE_NAME.toLowerCase()}:${r.COLUMN_NAME.toLowerCase()}`));

  // Helper function to add a column if missing using cached set
  async function addColumnIfNotExists(tableName, columnName, columnDefinition) {
    try {
      const key = `${tableName.toLowerCase()}:${columnName.toLowerCase()}`;
      if (!colSet.has(key)) {
        await db.execute(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition}`);
        console.log(`Column '${columnName}' successfully added to table '${tableName}'`);
      }
    } catch (err) {
      console.error(`Error checking/adding column '${columnName}' to '${tableName}':`, err.message);
    }
  }

  // ── Create Tables (If not already cached) ──────────────────────────────────

  if (!tableSet.has("companies")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS companies (
        id INT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL UNIQUE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("users")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INT PRIMARY KEY AUTO_INCREMENT,
        company_id INT NOT NULL,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        role ENUM('Super Admin', 'Admin', 'User') NOT NULL DEFAULT 'User',
        active TINYINT(1) DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
      )
    `);
  }

  if (!tableSet.has("permissions")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS permissions (
        id INT PRIMARY KEY AUTO_INCREMENT,
        code VARCHAR(100) NOT NULL UNIQUE,
        name VARCHAR(255) NOT NULL
      )
    `);
  }

  if (!tableSet.has("user_permissions")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS user_permissions (
        id INT PRIMARY KEY AUTO_INCREMENT,
        user_id INT NOT NULL,
        permission_id INT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
        UNIQUE KEY unique_user_perm (user_id, permission_id)
      )
    `);
  }

  if (!tableSet.has("audit_logs")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INT PRIMARY KEY AUTO_INCREMENT,
        company_id INT NULL,
        user_id INT NULL,
        action VARCHAR(255) NOT NULL,
        entity VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("email_schedules")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS email_schedules (
        id INT PRIMARY KEY AUTO_INCREMENT,
        time VARCHAR(5) NOT NULL,
        active TINYINT(1) DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("email_recipients")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS email_recipients (
        id INT PRIMARY KEY AUTO_INCREMENT,
        email VARCHAR(255) NOT NULL UNIQUE,
        active TINYINT(1) DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("smtp_settings")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS smtp_settings (
        id INT PRIMARY KEY AUTO_INCREMENT,
        host VARCHAR(255) NOT NULL,
        port INT NOT NULL DEFAULT 587,
        user VARCHAR(255) NOT NULL,
        pass VARCHAR(255) NOT NULL,
        from_name VARCHAR(255) NOT NULL DEFAULT 'TCP Monitor',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("email_logs")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS email_logs (
        id INT PRIMARY KEY AUTO_INCREMENT,
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        record_count INT DEFAULT 0,
        status ENUM('success','failed') DEFAULT 'success',
        error_message TEXT NULL,
        date_from DATE NULL,
        date_to DATE NULL,
        action VARCHAR(100) NULL,
        recipients TEXT NULL
      )
    `);
  }

  if (!tableSet.has("system_notifications")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS system_notifications (
        id          INT PRIMARY KEY AUTO_INCREMENT,
        service_name VARCHAR(50)  NOT NULL,
        severity    ENUM('info','warning','error','critical') NOT NULL DEFAULT 'info',
        title       VARCHAR(255) NOT NULL DEFAULT '',
        message     TEXT         NOT NULL,
        is_read     TINYINT(1)   NOT NULL DEFAULT 0,
        created_at  DATETIME     DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  if (!tableSet.has("tcp_messages")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS tcp_messages (
        id INT PRIMARY KEY AUTO_INCREMENT,
        received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        message TEXT,
        email_sent TINYINT(1) DEFAULT 0,
        email_sent_at DATETIME NULL
      )
    `);
  }

  if (!tableSet.has("user_tcp_configs")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS user_tcp_configs (
        id         INT AUTO_INCREMENT PRIMARY KEY,
        user_id    INT          NOT NULL,
        host       VARCHAR(45)  NOT NULL,
        port       SMALLINT UNSIGNED NOT NULL,
        is_active  TINYINT(1)   NOT NULL DEFAULT 1,
        created_at DATETIME     DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_user_host_port (user_id, host, port)
      )
    `);
  }

  // ── Safe Column Migrations ──────────────────────────────────────────────────
  await addColumnIfNotExists("tcp_messages", "company_id", "INT NOT NULL DEFAULT 1");
  await addColumnIfNotExists("tcp_messages", "port", "SMALLINT UNSIGNED NULL");
  await addColumnIfNotExists("tcp_messages", "image", "VARCHAR(500) NULL");
  await addColumnIfNotExists("tcp_messages", "folder_path", "VARCHAR(500) NULL");
  await addColumnIfNotExists("tcp_messages", "barcode", "TEXT NULL COMMENT 'Barcode data parsed from TCP message after |, multiple values stored as |'");
  await addColumnIfNotExists("user_tcp_configs", "folder_path", "VARCHAR(500) NULL");
  await addColumnIfNotExists("email_logs", "company_id", "INT NOT NULL DEFAULT 1");
  await addColumnIfNotExists("email_schedules", "company_id", "INT NOT NULL DEFAULT 1");
  await addColumnIfNotExists("email_recipients", "company_id", "INT NOT NULL DEFAULT 1");
  await addColumnIfNotExists("system_notifications", "company_id", "INT NOT NULL DEFAULT 1");
  await addColumnIfNotExists("smtp_settings", "company_id", "INT NOT NULL DEFAULT 1");

  // ── Seeding Default Data ───────────────────────────────────────────────────
  
  // Default Company
  const [companies] = await db.query("SELECT id FROM companies LIMIT 1");
  let defaultCompanyId = 1;
  if (companies.length === 0) {
    const [result] = await db.execute("INSERT INTO companies (name) VALUES ('Default Company')");
    defaultCompanyId = result.insertId;
    console.log(`Default company seeded with ID: ${defaultCompanyId}`);
  } else {
    defaultCompanyId = companies[0].id;
  }

  // Seed Permissions
  const permList = [
    { code: "VIEW_DASHBOARD", name: "View Dashboard" },
    { code: "VIEW_RECORDS", name: "View Records" },
    { code: "SEND_EMAIL", name: "Send Email" },
    { code: "VIEW_EMAIL_LOGS", name: "View Email Logs" },
    { code: "MANAGE_RECIPIENTS", name: "Manage Recipients" },
    { code: "MANAGE_SCHEDULES", name: "Manage Schedules" },
    { code: "VIEW_NOTIFICATIONS", name: "View Notifications" },
    { code: "MANAGE_SETTINGS", name: "Manage Settings" },
    { code: "CREATE_USERS", name: "Create Users" },
    { code: "EDIT_USERS", name: "Edit Users" },
    { code: "DELETE_USERS", name: "Delete Users" },
    { code: "MANAGE_TCP_CONFIG", name: "Manage TCP Config" },
  ];

  for (const perm of permList) {
    const [exist] = await db.query("SELECT id FROM permissions WHERE code = ?", [perm.code]);
    if (exist.length === 0) {
      await db.execute("INSERT INTO permissions (code, name) VALUES (?, ?)", [perm.code, perm.name]);
    }
  }

  // Super Admin user
  const [users] = await db.query("SELECT id FROM users LIMIT 1");
  if (users.length === 0) {
    const hashedPass = hashPassword("Password123");
    const [result] = await db.execute(
      "INSERT INTO users (company_id, name, email, password, role, active) VALUES (?, ?, ?, ?, 'Super Admin', 1)",
      [defaultCompanyId, "Super Admin", "superadmin@tcp.com", hashedPass]
    );
    const superUserId = result.insertId;
    console.log(`Default Super Admin user seeded (superadmin@tcp.com / Password123) with ID: ${superUserId}`);

    // Assign all permissions to the Super Admin
    const [allPerms] = await db.query("SELECT id FROM permissions");
    for (const p of allPerms) {
      await db.execute("INSERT IGNORE INTO user_permissions (user_id, permission_id) VALUES (?, ?)", [
        superUserId,
        p.id,
      ]);
    }
    console.log("All permissions assigned to default Super Admin user.");
  }
}

module.exports = initSchema;
