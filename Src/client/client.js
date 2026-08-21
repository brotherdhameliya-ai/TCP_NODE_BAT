const net    = require("net");
const path   = require("path");
const fs     = require("fs");
const db     = require("../config/db");
const logger = require("../services/logger");
const { insertNotification } = require(path.resolve(__dirname, "../../TCP-Email/src/utils/notifyDB"));

const RECONNECT_DELAY = Number(process.env.RECONNECT_DELAY || 5000);
const INITIAL_MESSAGE = process.env.INITIAL_MESSAGE || "";

// key: "userId:host:port" -> { socket, timer }
const connections = new Map();
// users who have explicitly logged out — suppress reconnect
const loggedOut = new Set();

function connKey(userId, host, port) {
  return `${userId}:${host}:${port}`;
}

function notify(severity, title, message) {
  insertNotification({ service_name: "TCP Node", severity, title, message, company_id: 1 }).catch(() => {});
}

async function findMatchingImage(folderPath, identifier) {
  if (!folderPath) return null;
  try {
    const files = fs.readdirSync(folderPath);
    const match = files.find(f => path.parse(f).name === identifier);
    return match || null;
  } catch (e) {
    logger.warn(`[image-search] Cannot read folder ${folderPath}: ${e.message}`);
    return null;
  }
}

function connectOne(userId, host, port) {
  if (loggedOut.has(userId)) return; // user is logged out, do not reconnect
  const key = connKey(userId, host, port);
  if (connections.has(key)) return; // already connected

  const socket = new net.Socket();
  let isConnected = false;
  connections.set(key, { socket, timer: null });

  logger.info(`[User:${userId}] CONNECTING ${host}:${port}`);
  console.log(`🔄 [User:${userId}] Connecting ${host}:${port}`);

  socket.connect(Number(port), host, () => {
    isConnected = true;
    logger.info(`[User:${userId}] CONNECTED ${host}:${port}`);
    console.log(`✅ [User:${userId}] Connected ${host}:${port}`);
    notify("info", "TCP Connected", `User ${userId} connected to ${host}:${port}`);

    if (INITIAL_MESSAGE) socket.write(INITIAL_MESSAGE + "\r\n");
  });

  socket.on("data", async (data) => {
    if (!isConnected) return; // ignore data after disconnect
    const text = data.toString().trim();
    if (!text) return;
    logger.info(`[User:${userId}][${host}:${port}] ${text}`);
    console.log(`📩 [User:${userId}][${port}]`, text);
    try {
      // ── Parse barcode from message ─────────────────────────────────────
      // Format: <identifier>|<barcode1>|<barcode2>|...
      // The identifier (before first |) is used for image-file matching.
      // Everything after the first | is the barcode string (stored as-is with |).
      // If no | is present, the full text is the identifier; barcode = the full text (NR value).
      const pipeIdx   = text.indexOf("|");
      const identifier = pipeIdx === -1 ? text : text.substring(0, pipeIdx);
      const barcode    = pipeIdx === -1 ? text : text.substring(pipeIdx + 1);

      // Look up folder_path for this user
      const [[config]] = await db.execute(
        "SELECT folder_path FROM user_tcp_configs WHERE user_id = ? AND host = ? AND port = ? LIMIT 1",
        [userId, host, Number(port)]
      );
      const folderPath = config?.folder_path || null;
      const matchedImage = await findMatchingImage(folderPath, identifier);
      if (matchedImage)
        logger.info(`[User:${userId}][${port}] Image matched: ${matchedImage}`);
      else if (folderPath)
        logger.info(`[User:${userId}][${port}] No image match for "${identifier}" in ${folderPath}`);

      console.log(`🗂️  [User:${userId}][${port}] folder_path=${folderPath} | matched=${matchedImage} | barcode=${barcode}`);

      await db.execute(
        "INSERT INTO tcp_messages (message, company_id, port, image, folder_path, barcode) VALUES (?, 1, ?, ?, ?, ?)",
        [text, Number(port), matchedImage, folderPath, barcode]
      );
      logger.info(`[User:${userId}][${port}] Saved to tcp_messages image=${matchedImage} barcode=${barcode}`);
    } catch (e) {
      logger.error(`[User:${userId}][${port}] DB ERROR: ${e.message}`);
    }
  });


  socket.on("end", () => {
    logger.info(`[User:${userId}][${host}:${port}] server ended connection`);
  });

  socket.on("close", () => {
    isConnected = false;
    logger.info(`[User:${userId}][${host}:${port}] closed — retrying in ${RECONNECT_DELAY}ms`);
    console.log(`❌ [User:${userId}][${port}] disconnected`);

    socket.removeAllListeners();
    socket.destroy();

    // If user logged out or entry was removed, do NOT reconnect
    if (loggedOut.has(userId) || !connections.has(key)) return;

    notify("warning", "TCP Closed", `${host}:${port} closed for user ${userId}`);

    // Double-check DB is_active before scheduling reconnect
    db.execute(
      "SELECT is_active FROM user_tcp_configs WHERE user_id = ? AND host = ? AND port = ? LIMIT 1",
      [userId, host, Number(port)]
    ).then(([[cfg]]) => {
      if (!cfg || !cfg.is_active || loggedOut.has(userId) || !connections.has(key)) {
        connections.delete(key);
        console.log(`🔒 [User:${userId}][${port}] is_active=0 or logged out — reconnect suppressed`);
        return;
      }
      const timer = setTimeout(() => {
        connections.delete(key);
        connectOne(userId, host, port);
      }, RECONNECT_DELAY);
      connections.set(key, { socket: null, timer });
    }).catch(() => {
      connections.delete(key);
    });
  });

  socket.on("error", (err) => {
    logger.error(`[User:${userId}][${host}:${port}] ERROR: ${err.message}`);
    console.log(`🚨 [User:${userId}][${port}] ERROR:`, err.message);
  });
}

function disconnectUser(userId, host, port) {
  const key = connKey(userId, host, port);
  const entry = connections.get(key);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  if (entry.socket) { entry.socket.removeAllListeners(); entry.socket.destroy(); }
  connections.delete(key);
  logger.info(`[User:${userId}] Disconnected ${host}:${port}`);
}

function disconnectAllForUser(userId) {
  loggedOut.delete(userId); // clear logout flag when explicitly disconnecting for config update
  for (const key of connections.keys()) {
    if (key.startsWith(`${userId}:`)) {
      const entry = connections.get(key);
      if (entry.timer) clearTimeout(entry.timer);
      connections.delete(key); // delete BEFORE destroy so close handler sees no entry
      if (entry.socket) { entry.socket.removeAllListeners(); entry.socket.destroy(); }
    }
  }
}

function logoutUser(userId) {
  loggedOut.add(userId); // mark as logged out — suppresses all reconnects
  for (const key of [...connections.keys()]) {
    if (key.startsWith(`${userId}:`)) {
      const entry = connections.get(key);
      if (entry.timer) clearTimeout(entry.timer);
      connections.delete(key); // delete BEFORE destroy
      if (entry.socket) { entry.socket.removeAllListeners(); entry.socket.destroy(); }
    }
  }
  logger.info(`[User:${userId}] logged out — all TCP connections stopped`);
  console.log(`🔒 [User:${userId}] logged out — TCP connections stopped`);
}

async function loadAndConnectUser(userId) {
  loggedOut.delete(userId); // clear logout flag on reconnect
  try {
    const [rows] = await db.execute(
      "SELECT host, port FROM user_tcp_configs WHERE user_id = ? AND is_active = 1",
      [userId]
    );
    rows.forEach(({ host, port }) => connectOne(userId, host, port));
    return rows;
  } catch (e) {
    logger.error(`Failed to load TCP config for user ${userId}: ${e.message}`);
    return [];
  }
}

async function loadAll() {
  try {
    const [rows] = await db.execute(
      "SELECT DISTINCT user_id, host, port FROM user_tcp_configs WHERE is_active = 1"
    );
    rows.forEach(({ user_id, host, port }) => connectOne(user_id, host, port));
    logger.info(`TCP client: loaded ${rows.length} connection(s) from DB`);
  } catch (e) {
    logger.error(`TCP client loadAll error: ${e.message}`);
  }
}

function stopAll() {
  for (const [key, entry] of connections.entries()) {
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.socket) { entry.socket.removeAllListeners(); entry.socket.destroy(); }
  }
  connections.clear();
}

module.exports = { connectOne, disconnectUser, disconnectAllForUser, logoutUser, loadAndConnectUser, loadAll, stopAll };
