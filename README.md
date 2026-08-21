# TCP Monitor — Complete Setup Guide

A step-by-step guide for setting up and running the TCP Monitor system on your computer.
No technical knowledge required — just follow each step carefully.

---

## What Is This System?

This system listens to cameras (or any TCP device) over the network, records their messages into a database, and lets you view live logs and send email reports — all from a web dashboard.

It has **4 parts** that work together:

| Part | What It Does |
|------|-------------|
| **Main API (app.js)** | Listens to cameras via TCP and saves data |
| **Dashboard (TCP-email-dashboard)** | Web page to view live logs and manage cameras |
| **Email Service (TCP-Email)** | Sends scheduled email reports |
| **Cleanup Service (TCP-node-cleanup)** | Automatically deletes old data |

---

## Before You Start — Install These First

You need to install these programs on your computer **one time only**.

### Step 1 — Install Node.js

1. Open your web browser and go to: **https://nodejs.org**
2. Click the big green button that says **"LTS"** (recommended for most users)
3. Download and run the installer
4. Click **Next** on every screen and then **Install**
5. When finished, click **Finish**

**To check it worked:** Open the Start Menu, search for `cmd`, open **Command Prompt**, and type:
```
node --version
```
You should see a version number like `v20.x.x`. If you do, Node.js is installed.

---

### Step 2 — Install MySQL (Database)

The system stores camera data in a database called MySQL.

1. Go to: **https://dev.mysql.com/downloads/installer/**
2. Download **MySQL Installer for Windows** (the smaller "web" version is fine)
3. Run the installer
4. When asked for a setup type, choose **"Developer Default"** and click **Next**
5. Follow the steps and click **Execute** when asked to install
6. During configuration, it will ask you to set a **root password** — type a password you will remember (or leave it blank if you prefer)
7. Keep clicking **Next** and **Finish**

**To check it worked:** Open Command Prompt and type:
```
mysql --version
```
You should see something like `mysql  Ver 8.x.x`.

---

## Setting Up the Project

### Step 3 — Open the Project Folder

1. Find the project folder on your computer (the folder containing `app.js` and `setup.bat`)
2. Click on the address bar at the top of the File Explorer window
3. Type `cmd` and press **Enter** — a Command Prompt window opens inside that folder

---

### Step 4 — Configure the Settings File

The `.env` file controls how the system works. Open it with Notepad:

1. In the project folder, find the file named `.env`
2. Right-click on it → **Open with** → **Notepad**

Here are the settings you may need to change:

```
# ── Database ──────────────────────────────────────────────
DB_HOST=localhost          ← Leave as "localhost" (your own computer)
DB_PORT=3306               ← Leave as 3306 (default MySQL port)
DB_USER=root               ← Your MySQL username (default: root)
DB_PASSWORD=               ← Your MySQL password (leave blank if none)
DB_NAME=tcp_logs           ← Leave as is

# ── Ports ────────────────────────────────────────────────
API_PORT=8001              ← Main app runs on this port
EMAIL_PORT=4001            ← Email service runs on this port

# ── Migration Security ────────────────────────────────────
MIGRATE_API_KEY=tcp_migrate_secret  ← Change this before going public

# ── Email (for sending reports) ──────────────────────────
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your@gmail.com   ← Your Gmail address
SMTP_PASS=your_app_password ← Your Gmail App Password (see note below)
SMTP_FROM=TCP Monitor <your@gmail.com>

# ── Auto Cleanup ─────────────────────────────────────────
ENABLE_AUTO_CLEANUP=true   ← Set to "false" to disable auto-delete
DATA_RETENTION_DAYS=30     ← Delete data older than this many days
CLEANUP_TIME=11:00         ← Time of day to run cleanup (24-hour format)
```

> **Gmail App Password Note:** If you use Gmail for sending emails, you need a special App Password.
> Go to your Google Account → Security → 2-Step Verification → App passwords. Generate one and paste it in `SMTP_PASS`.

> **Port Note:** The Dashboard proxy automatically reads `API_PORT` and `EMAIL_PORT` from this `.env` file. You only need to change ports in one place.

Save the file after making changes.

---

## Running the System (Production)

### ✅ One-Click Setup — `setup.bat`

Double-click **`setup.bat`** in the project folder. This single file does everything:

| Step | What It Does |
|------|-------------|
| 1 | Installs all npm dependencies for all 4 services |
| 2 | Connects to MySQL and verifies the database |
| 3 | Runs all migrations (creates all 15 required tables) |
| 4 | Verifies every required table exists |
| 5 | Checks database health (users, companies, permissions) |
| 6 | Starts test servers and verifies all 52 API routes are registered |
| 7 | Builds the React dashboard for production |

When complete you will see:
```
============================================================
  TCP Monitor has been successfully configured!
  Please run start.bat to launch the production server.
============================================================
```

> Run `setup.bat` **once** on a new machine, or whenever you update the project.

---

### ✅ One-Click Start — `start.bat`

Double-click **`start.bat`** every time you want to start the system. It:

1. Validates your `.env` file exists
2. Tests the MySQL database connection
3. Confirms all 15 required tables are present
4. Starts all 4 services together in production mode

**You must run `setup.bat` at least once before using `start.bat`.**

---

## Database Migrations

The migration system runs automatically when you run `setup.bat`. It is safe to run multiple times — every step is idempotent (skips anything already in place).

### What gets created (15 tables total)

| Phase | Tables Created |
|-------|---------------|
| Phase 1 (schema.sql) | `camera_configs`, `tcp_logs`, `app_settings` |
| Phase 2 (TCP-Email) | `companies`, `users`, `permissions`, `user_permissions`, `audit_logs`, `email_schedules`, `email_recipients`, `smtp_settings`, `email_logs`, `system_notifications`, `tcp_messages`, `user_tcp_configs` |

### Manual Migration via API

You can also trigger migrations manually while the server is running:

**Browser (easiest):**
```
http://localhost:8001/api/migrate?key=tcp_migrate_secret
```

**Command Prompt:**
```
curl "http://localhost:8001/api/migrate?key=tcp_migrate_secret"
```

**PowerShell:**
```powershell
Invoke-RestMethod -Uri "http://localhost:8001/api/migrate?key=tcp_migrate_secret"
```

**Postman / Insomnia:**

| Field | Value |
|-------|-------|
| Method | `GET` or `POST` |
| URL | `http://localhost:8001/api/migrate` |
| GET param | `key = tcp_migrate_secret` |
| POST header | `X-Migrate-Key: tcp_migrate_secret` |

#### Success response example

```json
{
  "success": true,
  "message": "All migrations applied successfully.",
  "elapsed_ms": 312,
  "log": [
    "── Phase 1: root schema.sql ──",
    "  ✓ CREATE DATABASE IF NOT EXISTS tcp_logs…",
    "  ✓ CREATE TABLE IF NOT EXISTS camera_configs…",
    "── Phase 1 complete ──",
    "── Phase 2: TCP-Email schema ──",
    "  ✓ CREATE TABLE IF NOT EXISTS companies",
    "  – Column tcp_messages.company_id already exists, skipped",
    "  ✓ CREATE TABLE IF NOT EXISTS user_tcp_configs",
    "  ✓ Seeded Super Admin user (id=1) with all permissions",
    "── Phase 2 complete ──"
  ],
  "default_credentials": {
    "email": "superadmin@tcp.com",
    "password": "Password123"
  }
}
```

#### Default login credentials (created automatically on first migration)

| Field | Value |
|-------|-------|
| Email | `superadmin@tcp.com` |
| Password | `Password123` |

> **Security note:** The migration key is set in `.env` as `MIGRATE_API_KEY`. Change it from the default `tcp_migrate_secret` before exposing the server on any network beyond your own computer.

---

## Using the Dashboard

Once the system is running, open your browser and go to:
```
http://localhost:5173
```

From the dashboard you can:
- **View live camera logs** as they come in
- **Add or remove cameras** (name, IP address, port number)
- **Enable or disable** individual cameras
- **Configure email reports** to be sent automatically
- **View camera connection status** (connected / listening / error)
- **Manage users and permissions** via the Super Admin account
- **View system notifications** and email logs

---

## Development Mode

If you are a developer and want live-reload while editing code:

```
npm run dev:all
```

This starts all 4 services in development mode with `nodemon` (auto-restart on file changes). Each service shows output in a different color.

| Color | Service |
|-------|---------|
| Cyan | Main API |
| Yellow | Cleanup Service |
| Green | Email Service |
| Magenta | Dashboard (Vite dev server) |

---

## NPM Scripts Reference

| Script | Command | What It Does |
|--------|---------|-------------|
| `npm start` | `node app.js` | Start Main API only |
| `npm run dev` | `nodemon app.js` | Start Main API with auto-reload |
| `npm run dev:all` | `concurrently …` | Start all 4 services in dev mode |
| `npm run start:all` | `concurrently …` | Start all 4 services in production mode |
| `npm run build:dashboard` | `npm run build --prefix TCP-email-dashboard` | Build React dashboard for production |

---

## Stopping the System

To stop the system, click on the Command Prompt window running `start.bat` and press **Ctrl + C**, then type `Y` and press **Enter** when asked.

---

## API Routes Reference

### Main API (port `API_PORT`, default `8001`)

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `GET` | `/api/cameras` | No | List all camera configs |
| `POST` | `/api/cameras` | No | Create a new camera config |
| `PUT` | `/api/cameras/:id` | No | Update a camera config |
| `DELETE` | `/api/cameras/:id` | No | Delete a camera config |
| `GET` | `/api/logs` | No | Get recent TCP logs |
| `GET` | `/api/statuses` | No | Get live TCP connection statuses |
| `GET` | `/api/tcp-image` | No | Serve matched image file |
| `GET` | `/api/migrate` | Key | Run all database migrations |
| `POST` | `/api/migrate` | Key | Run all database migrations |
| `GET` | `/api/tcp-client-config` | JWT | Get user TCP client config |
| `PUT` | `/api/tcp-client-config` | JWT | Update user TCP client config |
| `POST` | `/api/tcp-client-config/disconnect` | JWT | Disconnect user TCP clients |
| `POST` | `/api/tcp-client-config/reconnect` | JWT | Reconnect user TCP clients |

### Email API (port `EMAIL_PORT`, default `4001`)

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/api/auth/login` | No | Login |
| `GET` | `/api/auth/me` | JWT | Get current user |
| `GET` | `/api/companies` | JWT | List companies |
| `POST` | `/api/companies` | JWT | Create company |
| `GET` | `/api/users` | JWT | List users |
| `POST` | `/api/users` | JWT | Create user |
| `PUT` | `/api/users/:id` | JWT | Update user |
| `DELETE` | `/api/users/:id` | JWT | Delete user |
| `GET` | `/api/users/:id/permissions` | JWT | Get user permissions |
| `PUT` | `/api/users/:id/permissions` | JWT | Update user permissions |
| `GET` | `/api/schedules` | JWT | List email schedules |
| `POST` | `/api/schedules` | JWT | Create schedule |
| `PUT` | `/api/schedules/:id` | JWT | Update schedule |
| `DELETE` | `/api/schedules/:id` | JWT | Delete schedule |
| `GET` | `/api/emails` | JWT | List email recipients |
| `POST` | `/api/emails` | JWT | Add recipient |
| `PUT` | `/api/emails/:id` | JWT | Update recipient |
| `DELETE` | `/api/emails/:id` | JWT | Remove recipient |
| `GET` | `/api/email-logs` | JWT | View email send history |
| `POST` | `/api/email-logs/send-now` | JWT | Send email now |
| `GET` | `/api/dashboard/stats` | JWT | Dashboard statistics |
| `GET` | `/api/dashboard/enhanced-stats` | JWT | Enhanced statistics |
| `GET` | `/api/dashboard/charts/messages-trend` | JWT | Messages trend chart |
| `GET` | `/api/dashboard/charts/email-status` | JWT | Email status chart |
| `GET` | `/api/dashboard/charts/daily-records` | JWT | Daily records chart |
| `GET` | `/api/dashboard/charts/email-history` | JWT | Email history chart |
| `GET` | `/api/dashboard/charts/busy-hours` | JWT | Busy hours chart |
| `GET` | `/api/messages/pending` | JWT | Pending messages |
| `GET` | `/api/records` | JWT | All records |
| `GET` | `/api/records/recent` | JWT | Recent records |
| `POST` | `/api/records/send-selected` | JWT | Email selected records |
| `POST` | `/api/records/send-filtered` | JWT | Email filtered records |
| `GET` | `/api/settings/smtp` | JWT | Get SMTP settings |
| `PUT` | `/api/settings/smtp` | JWT | Update SMTP settings |
| `POST` | `/api/settings/test-email` | JWT | Send test email |
| `GET` | `/api/notifications` | JWT | List notifications |
| `GET` | `/api/notifications/unread-count` | JWT | Unread notification count |
| `PUT` | `/api/notifications/read-all` | JWT | Mark all notifications read |
| `PUT` | `/api/notifications/:id/read` | JWT | Mark notification as read |

---

## Troubleshooting

| Problem | What to Try |
|---------|-------------|
| `node` is not recognized | Reinstall Node.js and restart your computer |
| `mysql` is not recognized | Restart your computer after installing MySQL |
| `setup.bat` fails at step 2 | Make sure MySQL is running and `.env` DB credentials are correct |
| `setup.bat` fails at step 6 | Ensure ports `API_PORT` and `EMAIL_PORT` in `.env` are not already in use |
| Dashboard shows proxy errors on startup | Wait 3–5 seconds and refresh — this is normal during the brief startup window |
| `start.bat` says "validation failed" | Run `setup.bat` first to install and migrate everything |
| Email not sending | Double-check your Gmail address and App Password in `.env` |
| Port already in use | Another program is using that port — change `API_PORT` or `EMAIL_PORT` in `.env` |
| Database connection error | Make sure MySQL is running and your password in `.env` is correct |
| Dashboard cannot reach API | Confirm `API_PORT` and `EMAIL_PORT` in `.env` match what the servers are actually listening on |

---

## Project Folder Structure

```
project/
├── app.js                    ← Main application entry point
├── .env                      ← All configuration settings (edit this)
├── schema.sql                ← Base database schema (Phase 1)
├── package.json              ← Root dependencies and npm scripts
├── setup.bat                 ← One-click setup: install + migrate + build
├── start.bat                 ← One-click start: validate + launch all services
├── scripts/
│   ├── setup-check.js        ← Full health check: DB, migrations, 52 API routes
│   └── start-check.js        ← Pre-start validation: .env, DB, tables
├── Src/
│   ├── services/             ← TCP server logic, logging
│   ├── models/               ← Database queries
│   ├── routes/               ← API endpoints (camera, migrate)
│   ├── controllers/          ← Request handlers
│   └── client/               ← TCP client connections
├── TCP-email-dashboard/      ← React web dashboard
│   ├── vite.config.js        ← Proxy config (reads ports from root .env)
│   ├── dist/                 ← Built production files (generated by setup.bat)
│   └── src/                  ← Dashboard source code
├── TCP-Email/                ← Email report service
│   └── src/
│       ├── app.js            ← Starts server immediately, runs init in background
│       └── models/schema.js  ← Optimized schema (2 batch queries vs 20+)
└── TCP-node-cleanup/         ← Auto data cleanup service
```

---

## Port Reference

| Service | Default Port | URL | Set In |
|---------|-------------|-----|--------|
| Main API | 8001 | http://localhost:8001 | `API_PORT` in `.env` |
| Email Service | 4001 | http://localhost:4001 | `EMAIL_PORT` in `.env` |
| Dashboard | 5173 | http://localhost:5173 | Fixed in `vite.config.js` |

> All backend ports can be changed in the `.env` file. The dashboard proxy automatically reads the new values — no other files need to be edited.

---

## Need Help?

If something is not working, check the `logs/` folder inside the project. Log files are named by date (e.g., `app-2026-08-19.log`) and contain detailed information about what went wrong.

Each sub-service also has its own `logs/` folder:
- `logs/` — Main API logs
- `TCP-Email/logs/` — Email service logs
- `TCP-node-cleanup/Src/logs/` — Cleanup service logs
