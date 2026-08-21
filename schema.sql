-- Run this once to set up the database schema

CREATE DATABASE IF NOT EXISTS tcp_logs;
USE tcp_logs;

-- Camera configurations table
CREATE TABLE IF NOT EXISTS camera_configs (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  camera_name VARCHAR(100)   NOT NULL,
  ip_address  VARCHAR(45)    NOT NULL,
  port        SMALLINT UNSIGNED NOT NULL,
  is_active   TINYINT(1)     NOT NULL DEFAULT 1,
  created_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ip_port (ip_address, port)
);

-- TCP logs table
CREATE TABLE IF NOT EXISTS tcp_logs (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  camera_id   INT            NULL,
  ip_address  VARCHAR(45)    NOT NULL,
  port        SMALLINT UNSIGNED NOT NULL,
  message     TEXT           NOT NULL,
  received_at DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (camera_id) REFERENCES camera_configs(id) ON DELETE SET NULL
);

-- App settings (key-value store)
CREATE TABLE IF NOT EXISTS app_settings (
  `key`   VARCHAR(100) PRIMARY KEY,
  `value` TEXT         NOT NULL
);
