"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SALT = Buffer.from("nia-capital-os-v1");
const SECRET_NAME = "NIA_MEMORY_KEY_PASSWORD";
const UPDATABLE_SECRETS = new Set([SECRET_NAME, "GEMINI_API_KEY"]);

function readSecureVault(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() ||
      (stat.mode & 0o777) !== 0o600) {
    throw new Error("VAULT_FILE_UNSAFE");
  }

  const fd = fs.openSync(file, fs.constants.O_RDONLY |
    (fs.constants.O_NOFOLLOW || 0));

  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || (opened.mode & 0o777) !== 0o600) {
      throw new Error("VAULT_FILE_UNSAFE");
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function decodePayload(raw) {
  if (!Buffer.isBuffer(raw) || raw.length < 28) {
    throw new Error("VAULT_PAYLOAD_INVALID");
  }

  const text = raw.toString("ascii");
  const isBase64 = !raw.includes(0) &&
    /^[A-Za-z0-9+/=\s]+$/.test(text);

  if (isBase64) {
    const decoded = Buffer.from(text.replace(/\s/g, ""), "base64");
    if (decoded.length >= 28) return decoded;
  }

  return raw;
}

function decryptVault(raw, masterPassword) {
  if (typeof masterPassword !== "string" || !masterPassword) {
    throw new Error("MASTER_PASSWORD_REQUIRED");
  }

  const payload = decodePayload(raw);
  const key = crypto.scryptSync(masterPassword, SALT, 32);

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm", key, payload.subarray(0, 12)
    );
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([
      decipher.update(payload.subarray(28)),
      decipher.final()
    ]).toString("utf8");
  } catch {
    throw new Error("VAULT_AUTHENTICATION_FAILED");
  } finally {
    key.fill(0);
  }
}

function encryptVault(plaintext, masterPassword) {
  const key = crypto.scryptSync(masterPassword, SALT, 32);
  const iv = crypto.randomBytes(12);

  try {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([
      cipher.update(Buffer.from(plaintext, "utf8")),
      cipher.final()
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
  } finally {
    key.fill(0);
  }
}

function replaceSecret(plaintext, name, value) {
  if (!UPDATABLE_SECRETS.has(name) ||
      typeof value !== "string" ||
      !value ||
      /[\r\n]/.test(value)) {
    throw new Error("INVALID_SECRET_UPDATE");
  }

  const lines = plaintext.split("\n");
  const matches = [];

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith(name + "=")) matches.push(i);
  }

  if (matches.length > 1) {
    throw new Error("DUPLICATE_SECRET_ENTRY");
  }

  if (matches.length === 1) {
    lines[matches[0]] = name + "=" + value;
  } else {
    const trailingNewline = plaintext.endsWith("\n");
    if (trailingNewline) lines.pop();
    lines.push(name + "=" + value);
    if (trailingNewline) lines.push("");
  }

  return lines.join("\n");
}

function atomicReplace(file, contents) {
  const directory = path.dirname(path.resolve(file));
  const target = path.join(directory, path.basename(file));
  const temp = path.join(
    directory,
    "." + path.basename(file) + ".tmp-" +
      process.pid + "-" + crypto.randomBytes(8).toString("hex")
  );

  let fd;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, contents);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    fs.renameSync(temp, target);

    const dirFd = fs.openSync(directory, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try {
      fs.unlinkSync(temp);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

function provisionMemoryPassword(options = {}) {
  const file = options.vaultPath;
  const masterPassword = options.masterPassword;

  if (typeof file !== "string" || !file ||
      typeof masterPassword !== "string" || !masterPassword) {
    throw new Error("VAULT_OPTIONS_REQUIRED");
  }

  const raw = readSecureVault(file);
  const plaintext = decryptVault(raw, masterPassword);
  const memoryPassword = crypto.randomBytes(32).toString("base64url");
  const updated = replaceSecret(
    plaintext, SECRET_NAME, memoryPassword
  );
  const encrypted = encryptVault(updated, masterPassword);

  atomicReplace(file, encrypted);
  return Object.freeze({ updated: true, secretName: SECRET_NAME });
}

function updateSecret(options = {}) {
  const { vaultPath, masterPassword, name, value } = options;
  if (typeof vaultPath !== "string" || !vaultPath ||
      typeof masterPassword !== "string" || !masterPassword ||
      typeof name !== "string" || !/^[A-Z][A-Z0-9_]{1,63}$/.test(name) ||
      typeof value !== "string" || !value || /[\r\n\0]/.test(value)) {
    throw new Error("VAULT_UPDATE_OPTIONS_INVALID");
  }
  const raw = readSecureVault(vaultPath);
  const plaintext = decryptVault(raw, masterPassword);
  const updated = replaceSecret(plaintext, name, value);
  atomicReplace(vaultPath, encryptVault(updated, masterPassword));
  return Object.freeze({ updated: true, secretName: name });
}

module.exports = Object.freeze({
  provisionMemoryPassword,
  updateSecret,
  decryptVault,
  encryptVault,
  readSecureVault
});
