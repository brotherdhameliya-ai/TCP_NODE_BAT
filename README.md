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

1. Find the project folder on your computer (the folder containing `app.js`)
2. Click on the address bar at the top of the File Explorer window
3. Type `cmd` and press **Enter** — a Command Prompt window opens inside that folder

---

### Step 4 — Set Up the Database

1. In the Command Prompt, type the following and press **Enter**:
   ```
   mysql -u root -p
   ```
2. It will ask for a password — type the MySQL root password you set during installation (press Enter if you left it blank)
3. You are now inside MySQL. Type the following and press **Enter**:
   ```
   source schema.sql
   ```
4. You should see messages like `Query OK`. Type `exit` and press **Enter** to leave MySQL.

This creates the database and all required tables automatically.

---

### Step 4b — Run All Migrations (Recommended Alternative)

Instead of running `schema.sql` manually, you can use the built-in migration endpoint to set up the **entire database in one step** — including all tables, column updates, and the default admin account.

**Requirements:** The Main API (Step 6 onwards) must be running before you call this endpoint.

#### Option A — Browser (easiest)

Once the Main API is running, paste this URL into any browser:

```
http://localhost:8000/api/migrate?key=tcp_migrate_secret
```

You will see a JSON response in the browser showing each migration step and the result.

#### Option B — Command Prompt

```
curl "http://localhost:8000/api/migrate?key=tcp_migrate_secret"
```

#### Option C — PowerShell

```powershell
Invoke-RestMethod -Uri "http://localhost:8000/api/migrate?key=tcp_migrate_secret"
```

#### Option D — Postman / Insomnia

| Field | Value |
|-------|-------|
| Method | `GET` or `POST` |
| URL | `http://localhost:8000/api/migrate` |
| GET param | `key = tcp_migrate_secret` |
| POST header | `X-Migrate-Key: tcp_migrate_secret` |

#### What it does

| Phase | What runs |
|-------|-----------|
| Phase 1 | Executes `schema.sql` — creates `camera_configs`, `tcp_logs`, `app_settings` |
| Phase 2 | Creates all TCP-Email tables, applies any pending column updates, seeds permissions and the default Super Admin account |

Safe to run multiple times — every step is idempotent (skips anything already in place).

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

### Step 5 — Configure the Settings File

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
API_PORT=4000              ← Main app runs on this port
EMAIL_PORT=4001            ← Email service runs on this port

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

Save the file after making changes.

---

### Step 6 — Install the Main App's Packages

In the Command Prompt (inside the project folder), type:
```
npm install
```
Wait for it to finish. You will see a progress bar. This may take 1–2 minutes.

---

### Step 7 — Install the Dashboard Packages

Type these commands one by one, pressing **Enter** after each:
```
cd TCP-email-dashboard
npm install
cd ..
```

---

### Step 8 — Install the Email Service Packages

```
cd TCP-Email
npm install
cd ..
```

---

### Step 9 — Install the Cleanup Service Packages

```
cd TCP-node-cleanup
npm install
cd ..
```

---

## Running the System

You need to open **4 separate Command Prompt windows** — one for each part of the system.

### Window 1 — Start the Main API (Camera Listener)

1. Open Command Prompt in the project folder
2. Type:
   ```
   npm start
   ```
3. You should see:
   ```
   🚀 API server running on http://localhost:4000
   🟢 TCP listening on ...
   ```

---

### Window 2 — Start the Cleanup Service

1. Open a **new** Command Prompt in the project folder
2. Type:
   ```
   cd TCP-node-cleanup
   npm start
   ```

---

### Window 3 — Start the Email Service

1. Open a **new** Command Prompt in the project folder
2. Type:
   ```
   cd TCP-Email
   npm start
   ```

---

### Window 4 — Start the Dashboard

1. Open a **new** Command Prompt in the project folder
2. Type:
   ```
   cd TCP-email-dashboard
   npm run dev
   ```
3. You will see a link like `http://localhost:5173` — open that in your web browser

---

### Quick Start (All at Once) — Optional

If you prefer to start everything in a single Command Prompt window, type:
```
npm run dev:all
```
This starts all 4 services together. Each one shows output in a different color.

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

---

## Stopping the System

To stop any service, click on its Command Prompt window and press **Ctrl + C**, then type `Y` and press **Enter** when asked.

---

## Troubleshooting

| Problem | What to Try |
|---------|-------------|
| `node` is not recognized | Reinstall Node.js and restart your computer |
| `mysql` is not recognized | Restart your computer after installing MySQL |
| `npm install` fails | Check your internet connection and try again |
| Dashboard doesn't open | Make sure Window 1 (Main API) is running first |
| No camera data showing | Check that the camera IP and port are correct in the dashboard |
| Email not sending | Double-check your Gmail address and App Password in `.env` |
| Port already in use error | Another program is using that port — change `API_PORT` in `.env` |
| Database connection error | Make sure MySQL is running and your password in `.env` is correct |

---

## Project Folder Structure

```
project/
├── app.js                  ← Main application entry point
├── .env                    ← All configuration settings (edit this)
├── schema.sql              ← Database setup script (run once)
├── package.json            ← Main app dependencies
├── Src/
│   ├── services/           ← TCP server logic, logging
│   ├── models/             ← Database queries
│   ├── routes/             ← API endpoints
│   ├── controllers/        ← Request handlers
│   └── client/             ← TCP client connections
├── TCP-email-dashboard/    ← Web dashboard (React)
├── TCP-Email/              ← Email report service
└── TCP-node-cleanup/       ← Auto data cleanup service
```

---

## Port Reference

| Service | Default Port | URL |
|---------|-------------|-----|
| Main API | 4000 | http://localhost:4000 |
| Email Service | 4001 | http://localhost:4001 |
| Dashboard | 5173 | http://localhost:5173 |

All ports can be changed in the `.env` file.

---

## Need Help?

If something is not working, check the `logs/` folder inside the project. Log files are named by date (e.g., `app-2026-08-19.log`) and contain detailed information about what went wrong.
