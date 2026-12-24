"use strict";

const crypto = require("crypto");

const VERSION = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ENVELOPE_AAD = Buffer.from("NIA-MEMORY-KEY-V1", "utf8");

function requirePassword(password) {
  if (typeof password !== "string" || password.length < 1) {
    throw new Error("MEMORY_PASSWORD_REQUIRED");
  }
}

function requireKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new Error("INVALID_MEMORY_KEY");
  }
}

function deriveWrappingKey(password, salt) {
  requirePassword(password);
  if (!Buffer.isBuffer(salt) || salt.length !== SALT_BYTES) {
    throw new Error("INVALID_MEMORY_SALT");
  }

  return crypto.scryptSync(password, salt, KEY_BYTES);
}

function createKeyEnvelope(password) {
  requirePassword(password);

  const dataKey = crypto.randomBytes(KEY_BYTES);
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const wrappingKey = deriveWrappingKey(password, salt);

  try {
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      wrappingKey,
      iv
    );
    cipher.setAAD(ENVELOPE_AAD);

    const ciphertext = Buffer.concat([
      cipher.update(dataKey),
      cipher.final()
    ]);

    return {
      version: VERSION,
      kdf: "scrypt",
      cipher: "aes-256-gcm",
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64")
    };
  } finally {
    wrappingKey.fill(0);
    dataKey.fill(0);
  }
}

function unwrapKeyEnvelope(envelope, password) {
  requirePassword(password);

  if (
    !envelope ||
    envelope.version !== VERSION ||
    envelope.kdf !== "scrypt" ||
    envelope.cipher !== "aes-256-gcm"
  ) {
    throw new Error("INVALID_MEMORY_KEY_ENVELOPE");
  }

  let salt;
  let iv;
  let tag;
  let ciphertext;

  try {
    salt = Buffer.from(envelope.salt, "base64");
    iv = Buffer.from(envelope.iv, "base64");
    tag = Buffer.from(envelope.tag, "base64");
    ciphertext = Buffer.from(envelope.ciphertext, "base64");
  } catch {
    throw new Error("INVALID_MEMORY_KEY_ENVELOPE");
  }

  if (
    salt.length !== SALT_BYTES ||
    iv.length !== IV_BYTES ||
    tag.length !== TAG_BYTES ||
    ciphertext.length !== KEY_BYTES
  ) {
    throw new Error("INVALID_MEMORY_KEY_ENVELOPE");
  }

  const wrappingKey = deriveWrappingKey(password, salt);

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      wrappingKey,
      iv
    );
    decipher.setAAD(ENVELOPE_AAD);
    decipher.setAuthTag(tag);

    const key = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]);

    requireKey(key);
    return key;
  } catch {
    throw new Error("MEMORY_KEY_AUTHENTICATION_FAILED");
  } finally {
    wrappingKey.fill(0);
  }
}

function encrypt(plaintext, key, associatedData) {
  requireKey(key);

  if (typeof plaintext !== "string") {
    throw new Error("INVALID_MEMORY_PLAINTEXT");
  }
  if (typeof associatedData !== "string" || !associatedData.length) {
    throw new Error("MEMORY_AAD_REQUIRED");
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const aad = Buffer.from(associatedData, "utf8");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final()
  ]);

  return {
    version: VERSION,
    cipher: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

function decrypt(payload, key, associatedData) {
  requireKey(key);

  if (
    !payload ||
    payload.version !== VERSION ||
    payload.cipher !== "aes-256-gcm" ||
    typeof associatedData !== "string" ||
    !associatedData.length
  ) {
    throw new Error("INVALID_ENCRYPTED_MEMORY_RECORD");
  }

  const iv = Buffer.from(payload.iv || "", "base64");
  const tag = Buffer.from(payload.tag || "", "base64");
  const ciphertext = Buffer.from(payload.ciphertext || "", "base64");

  if (
    iv.length !== IV_BYTES ||
    tag.length !== TAG_BYTES
  ) {
    throw new Error("INVALID_ENCRYPTED_MEMORY_RECORD");
  }

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      iv
    );
    decipher.setAAD(Buffer.from(associatedData, "utf8"));
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]).toString("utf8");
  } catch {
    throw new Error("MEMORY_RECORD_AUTHENTICATION_FAILED");
  }
}

module.exports = Object.freeze({
  createKeyEnvelope,
  unwrapKeyEnvelope,
  encrypt,
  decrypt
});
