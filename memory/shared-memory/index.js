"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const memoryCrypto = require("./crypto");

const DOMAINS = new Set([
  "executive",
  "conversation",
  "knowledge",
  "business",
  "operational"
]);

const CLASSIFICATIONS = new Set([
  "public",
  "internal",
  "confidential",
  "restricted"
]);

const MAX_RECORD_BYTES = 256 * 1024;
const MAX_LIMIT = 200;

function isPlainObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;
}

function validateName(value, label) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value)
  ) {
    throw new Error(`INVALID_${label.toUpperCase()}`);
  }
  return value;
}

function validateRecord(record) {
  if (!isPlainObject(record) || record.schemaVersion !== 1) {
    throw new Error("INVALID_MEMORY_RECORD");
  }

  if (!DOMAINS.has(record.domain)) {
    throw new Error("INVALID_MEMORY_DOMAIN");
  }

  if (!CLASSIFICATIONS.has(record.classification)) {
    throw new Error("INVALID_MEMORY_CLASSIFICATION");
  }

  validateName(record.stream, "stream");

  if (!isPlainObject(record.content)) {
    throw new Error("INVALID_MEMORY_CONTENT");
  }

  if (
    typeof record.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(record.id)
  ) {
    throw new Error("INVALID_MEMORY_ID");
  }

  return record;
}

function createMemoryService(options = {}) {
  if (typeof options.authorize !== "function") {
    throw new Error("AUTHORIZATION_FUNCTION_REQUIRED");
  }

  const recordStore = options.recordStore || null;

  if (recordStore !== null && (
    typeof recordStore.ensureStorage !== "function" ||
    typeof recordStore.insertEntry !== "function" ||
    typeof recordStore.readEntries !== "function"
  )) {
    throw new Error("INVALID_MEMORY_RECORD_STORE");
  }

  if (recordStore && !options.encryption) {
    throw new Error("POSTGRES_MEMORY_ENCRYPTION_REQUIRED");
  }

  if (!recordStore && (
    typeof options.storageDir !== "string" ||
    !options.storageDir.trim()
  )) {
    throw new Error("EXPLICIT_STORAGE_DIRECTORY_REQUIRED");
  }

  const storageDir = options.storageDir
    ? path.resolve(options.storageDir)
    : null;
  const recordsDir = storageDir
    ? path.join(storageDir, "records")
    : null;
  const authorize = options.authorize;
  const encryption = options.encryption || null;

  if (encryption !== null) {
    if (
      !isPlainObject(encryption) ||
      !isPlainObject(encryption.keyProvider) ||
      typeof encryption.keyProvider.getKey !== "function" ||
      (encryption.allowLegacyPlaintext !== undefined &&
       typeof encryption.allowLegacyPlaintext !== "boolean")
    ) {
      throw new Error("INVALID_MEMORY_ENCRYPTION_CONFIGURATION");
    }
  }

  const allowLegacyPlaintext = Boolean(
    encryption && encryption.allowLegacyPlaintext === true
  );

  async function acquireEncryptionKey() {
    if (!encryption) {
      throw new Error("MEMORY_ENCRYPTION_NOT_CONFIGURED");
    }

    const supplied = await encryption.keyProvider.getKey();

    if (!Buffer.isBuffer(supplied) || supplied.length !== 32) {
      throw new Error("INVALID_MEMORY_ENCRYPTION_KEY");
    }

    return Buffer.from(supplied);
  }


  async function ensureStorage() {
    if (recordStore) {
      await recordStore.ensureStorage();
      return;
    }

    await fs.promises.mkdir(storageDir, {
      recursive: true,
      mode: 0o700
    });

    const storageStat = await fs.promises.lstat(storageDir);

    if (
      !storageStat.isDirectory() ||
      storageStat.isSymbolicLink() ||
      (storageStat.mode & 0o077) !== 0
    ) {
      throw new Error("INVALID_MEMORY_STORAGE_DIRECTORY");
    }

    await fs.promises.mkdir(recordsDir, {
      recursive: true,
      mode: 0o700
    });

    const stat = await fs.promises.lstat(recordsDir);

    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      (stat.mode & 0o777) !== 0o700
    ) {
      throw new Error("INVALID_MEMORY_STORAGE_DIRECTORY");
    }
  }

  async function checkAccess(action, actor, details = {}) {
    if (!isPlainObject(actor) ||
        typeof actor.id !== "string" ||
        !actor.id.trim()) {
      throw new Error("MEMORY_ACTOR_REQUIRED");
    }

    const allowed = await authorize({
      action,
      actor: { id: actor.id },
      domain: details.domain || null,
      stream: details.stream || null,
      classification: details.classification || null
    });

    if (allowed !== true) {
      throw new Error("MEMORY_ACCESS_DENIED");
    }
  }

  function metadataFor(record) {
    return {
      id: record.id,
      domain: record.domain,
      stream: record.stream,
      classification: record.classification,
      createdAt: record.createdAt,
      actorId: record.actorId
    };
  }

  function metadataAAD(metadata) {
    return "NIA_SHARED_MEMORY_RECORD_V1:" + JSON.stringify({
      id: metadata.id,
      domain: metadata.domain,
      stream: metadata.stream,
      classification: metadata.classification,
      createdAt: metadata.createdAt,
      actorId: metadata.actorId
    });
  }

  function validateEncryptedMetadata(value, filename) {
    if (
      !isPlainObject(value) ||
      value.storageVersion !== 1 ||
      value.id !== filename ||
      !DOMAINS.has(value.domain) ||
      !CLASSIFICATIONS.has(value.classification) ||
      typeof value.stream !== "string" ||
      typeof value.createdAt !== "string" ||
      !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.actorId !== "string" ||
      !value.actorId.trim() ||
      !isPlainObject(value.encrypted)
    ) {
      throw new Error("INVALID_ENCRYPTED_MEMORY_RECORD");
    }

    validateName(value.stream, "stream");

    const expectedKeys = [
      "storageVersion", "id", "domain", "stream",
      "classification", "createdAt", "actorId", "encrypted"
    ].sort();

    if (
      Object.keys(value).sort().join("|") !==
      expectedKeys.join("|")
    ) {
      throw new Error("INVALID_ENCRYPTED_MEMORY_RECORD");
    }

    return metadataFor(value);
  }

  async function readPostgresRecords(actor) {
    const entries = await recordStore.readEntries();

    if (!Array.isArray(entries)) {
      throw new Error("INVALID_POSTGRES_MEMORY_RESULT");
    }

    const records = [];
    let key = null;

    try {
      for (const entry of entries) {
        if (
          !isPlainObject(entry) ||
          typeof entry.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.id)
        ) {
          throw new Error("INVALID_POSTGRES_MEMORY_ENTRY");
        }

        const parsed = entry.value;
        const metadata = validateEncryptedMetadata(parsed, entry.id);

        try {
          await checkAccess("read", actor, metadata);
        } catch (error) {
          if (error.message === "MEMORY_ACCESS_DENIED") continue;
          throw error;
        }

        if (!key) key = await acquireEncryptionKey();

        const plaintext = memoryCrypto.decrypt(
          parsed.encrypted,
          key,
          metadataAAD(metadata)
        );

        let record;
        try {
          record = validateRecord(JSON.parse(plaintext));
        } catch (error) {
          if (error instanceof SyntaxError) {
            throw new Error("INVALID_DECRYPTED_MEMORY_RECORD");
          }
          throw error;
        }

        if (
          record.id !== metadata.id ||
          record.domain !== metadata.domain ||
          record.stream !== metadata.stream ||
          record.classification !== metadata.classification ||
          record.createdAt !== metadata.createdAt ||
          record.actorId !== metadata.actorId
        ) {
          throw new Error("MEMORY_METADATA_MISMATCH");
        }

        records.push(record);
      }

      return records;
    } finally {
      if (key) key.fill(0);
    }
  }

  async function readRecords(actor) {
    await ensureStorage();

    if (recordStore) {
      return readPostgresRecords(actor);
    }

    const names = await fs.promises.readdir(recordsDir);
    const temporaryFiles = names.filter(name => name.endsWith(".tmp"));

    for (const name of temporaryFiles) {
      const validTemporaryName =
        /^[.][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]tmp$/.test(name);

      if (!validTemporaryName) {
        throw new Error("INVALID_MEMORY_TEMP_FILENAME");
      }

      throw new Error("INTERRUPTED_MEMORY_WRITE_DETECTED");
    }

    const files = names.filter(name => name.endsWith(".json"));
    const records = [];
    let key = null;

    try {
      for (const name of files) {
        const match = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/.exec(name);

        if (!match) {
          throw new Error("INVALID_MEMORY_RECORD_FILENAME");
        }

        const file = path.join(recordsDir, name);
        let handle;

        try {
          if (typeof fs.constants.O_NOFOLLOW !== "number") {
            throw new Error("MEMORY_NOFOLLOW_UNSUPPORTED");
          }

          handle = await fs.promises.open(
            file,
            fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
          );

          const stat = await handle.stat();

          if (
            !stat.isFile() ||
            stat.size < 1 ||
            stat.size > MAX_RECORD_BYTES ||
            (stat.mode & 0o400) === 0 ||
            (stat.mode & 0o077) !== 0
          ) {
            throw new Error("INVALID_MEMORY_RECORD_FILE");
          }

          const raw = await handle.readFile("utf8");
          let parsed;

          try {
            parsed = JSON.parse(raw);
          } catch (error) {
            if (error instanceof SyntaxError) {
              throw new Error("INCOMPLETE_MEMORY_RECORD");
            }
            throw error;
          }

          let record;

          if (
            isPlainObject(parsed) &&
            Object.prototype.hasOwnProperty.call(parsed, "storageVersion")
          ) {
            if (!encryption) {
              throw new Error("MEMORY_ENCRYPTION_REQUIRED");
            }

            const metadata = validateEncryptedMetadata(
              parsed,
              match[1]
            );

            try {
              await checkAccess("read", actor, metadata);
            } catch (error) {
              if (error.message === "MEMORY_ACCESS_DENIED") continue;
              throw error;
            }

            if (!key) key = await acquireEncryptionKey();

            const plaintext = memoryCrypto.decrypt(
              parsed.encrypted,
              key,
              metadataAAD(metadata)
            );

            try {
              record = validateRecord(JSON.parse(plaintext));
            } catch (error) {
              if (error instanceof SyntaxError) {
                throw new Error("INVALID_DECRYPTED_MEMORY_RECORD");
              }
              throw error;
            }

            if (
              record.id !== metadata.id ||
              record.domain !== metadata.domain ||
              record.stream !== metadata.stream ||
              record.classification !== metadata.classification ||
              record.createdAt !== metadata.createdAt ||
              record.actorId !== metadata.actorId
            ) {
              throw new Error("MEMORY_METADATA_MISMATCH");
            }
          } else {
            if (encryption && !allowLegacyPlaintext) {
              throw new Error("PLAINTEXT_MEMORY_RECORD_REJECTED");
            }

            record = validateRecord(parsed);

            if (record.id !== match[1]) {
              throw new Error("MEMORY_RECORD_FILENAME_MISMATCH");
            }

            try {
              await checkAccess("read", actor, record);
            } catch (error) {
              if (error.message === "MEMORY_ACCESS_DENIED") continue;
              throw error;
            }
          }

          if (record.id !== match[1]) {
            throw new Error("MEMORY_RECORD_FILENAME_MISMATCH");
          }

          records.push(record);
        } catch (error) {
          if (error.code === "ELOOP") {
            throw new Error("INVALID_MEMORY_RECORD_FILE");
          }
          throw error;
        } finally {
          if (handle) await handle.close();
        }
      }

      return records;
    } finally {
      if (key) key.fill(0);
    }
  }

  async function countStoredRecords() {
    await ensureStorage();

    if (recordStore) {
      const entries = await recordStore.readEntries();

      if (!Array.isArray(entries)) {
        throw new Error("INVALID_POSTGRES_MEMORY_RESULT");
      }

      for (const entry of entries) {
        if (
          !isPlainObject(entry) ||
          typeof entry.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.id)
        ) {
          throw new Error("INVALID_POSTGRES_MEMORY_ENTRY");
        }

        validateEncryptedMetadata(entry.value, entry.id);
      }

      return entries.length;
    }

    const names = await fs.promises.readdir(recordsDir);
    const temporaryFiles = names.filter(name => name.endsWith(".tmp"));

    for (const name of temporaryFiles) {
      const validTemporaryName =
        /^[.][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]tmp$/.test(name);

      if (!validTemporaryName) {
        throw new Error("INVALID_MEMORY_TEMP_FILENAME");
      }

      throw new Error("INTERRUPTED_MEMORY_WRITE_DETECTED");
    }

    const files = names.filter(name => name.endsWith(".json"));
    let count = 0;

    for (const name of files) {
      const match = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/.exec(name);

      if (!match) {
        throw new Error("INVALID_MEMORY_RECORD_FILENAME");
      }

      const file = path.join(recordsDir, name);
      let handle;

      try {
        if (typeof fs.constants.O_NOFOLLOW !== "number") {
          throw new Error("MEMORY_NOFOLLOW_UNSUPPORTED");
        }

        handle = await fs.promises.open(
          file,
          fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
        );

        const stat = await handle.stat();

        if (
          !stat.isFile() ||
          stat.size < 1 ||
          stat.size > MAX_RECORD_BYTES ||
          (stat.mode & 0o400) === 0 ||
          (stat.mode & 0o077) !== 0
        ) {
          throw new Error("INVALID_MEMORY_RECORD_FILE");
        }

        const raw = await handle.readFile("utf8");
        let parsed;

        try {
          parsed = JSON.parse(raw);
        } catch (error) {
          if (error instanceof SyntaxError) {
            throw new Error("INCOMPLETE_MEMORY_RECORD");
          }
          throw error;
        }

        if (
          isPlainObject(parsed) &&
          Object.prototype.hasOwnProperty.call(parsed, "storageVersion")
        ) {
          if (!encryption) {
            throw new Error("MEMORY_ENCRYPTION_REQUIRED");
          }

          validateEncryptedMetadata(parsed, match[1]);
        } else {
          if (encryption && !allowLegacyPlaintext) {
            throw new Error("PLAINTEXT_MEMORY_RECORD_REJECTED");
          }

          const record = validateRecord(parsed);

          if (record.id !== match[1]) {
            throw new Error("MEMORY_RECORD_FILENAME_MISMATCH");
          }
        }

        count++;
      } catch (error) {
        if (error.code === "ELOOP") {
          throw new Error("INVALID_MEMORY_RECORD_FILE");
        }
        throw error;
      } finally {
        if (handle) await handle.close();
      }
    }

    return count;
  }

  async function persist(record) {
    await ensureStorage();

    const filename = record.id + ".json";
    const destination = recordStore
      ? null
      : path.join(recordsDir, filename);
    const temporary = recordStore
      ? null
      : path.join(
          recordsDir,
          "." + record.id + "." + crypto.randomUUID() + ".tmp"
        );

    let serialized;
    let envelope = null;
    let key = null;

    try {
      if (encryption) {
        key = await acquireEncryptionKey();
        const metadata = metadataFor(record);

        envelope = {
          storageVersion: 1,
          ...metadata,
          encrypted: memoryCrypto.encrypt(
            JSON.stringify(record),
            key,
            metadataAAD(metadata)
          )
        };

        serialized = JSON.stringify(envelope);
      } else {
        serialized = JSON.stringify(record);
      }

      if (Buffer.byteLength(serialized, "utf8") > MAX_RECORD_BYTES) {
        throw new Error("MEMORY_RECORD_TOO_LARGE");
      }

      if (recordStore) {
        if (!envelope) {
          throw new Error("POSTGRES_MEMORY_ENCRYPTION_REQUIRED");
        }
        await recordStore.insertEntry(record.id, envelope);
        return;
      }

      await fs.promises.writeFile(temporary, serialized, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600
      });

      await fs.promises.copyFile(
        temporary,
        destination,
        fs.constants.COPYFILE_EXCL
      );

      await fs.promises.unlink(temporary);
    } catch (error) {
      if (temporary) {
        await fs.promises.rm(temporary, { force: true }).catch(() => {});
      }
      throw error;
    } finally {
      if (key) key.fill(0);
    }
  }

  async function visibleRecords(actor, records, filters = {}) {
    return records.filter(record => {
      if (filters.domain && record.domain !== filters.domain) return false;
      if (filters.stream && record.stream !== filters.stream) return false;
      return true;
    });
  }

  return Object.freeze({
    async record(input, actor) {
      if (!isPlainObject(input)) {
        throw new Error("INVALID_MEMORY_INPUT");
      }

      if (!DOMAINS.has(input.domain)) {
        throw new Error("INVALID_MEMORY_DOMAIN");
      }

      if (!CLASSIFICATIONS.has(input.classification)) {
        throw new Error("INVALID_MEMORY_CLASSIFICATION");
      }

      const stream = validateName(input.stream, "stream");

      if (!isPlainObject(input.content)) {
        throw new Error("INVALID_MEMORY_CONTENT");
      }

      if (
        typeof input.source !== "string" ||
        !input.source.trim() ||
        input.source.length > 120
      ) {
        throw new Error("INVALID_MEMORY_SOURCE");
      }

      const record = {
        schemaVersion: 1,
        id: crypto.randomUUID(),
        domain: input.domain,
        stream,
        content: input.content,
        source: input.source,
        classification: input.classification,
        createdAt: new Date().toISOString(),
        actorId: actor && actor.id
      };

      validateRecord(record);

      if (
        Buffer.byteLength(JSON.stringify(record), "utf8") >
        MAX_RECORD_BYTES
      ) {
        throw new Error("MEMORY_RECORD_TOO_LARGE");
      }

      await checkAccess("record", actor, record);
      await persist(record);

      return record;
    },

    async recall(filters = {}, actor) {
      if (!isPlainObject(filters)) {
        throw new Error("INVALID_MEMORY_FILTERS");
      }

      if (filters.domain && !DOMAINS.has(filters.domain)) {
        throw new Error("INVALID_MEMORY_DOMAIN");
      }

      if (filters.stream) validateName(filters.stream, "stream");

      const limit = filters.limit === undefined
        ? 50
        : filters.limit;

      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        throw new Error("INVALID_MEMORY_LIMIT");
      }

      const records = await readRecords(actor);
      const visible = await visibleRecords(actor, records, filters);

      return visible
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);
    },

    async search(input, actor) {
      if (!isPlainObject(input) ||
          typeof input.query !== "string" ||
          !input.query.trim() ||
          input.query.length > 500) {
        throw new Error("INVALID_MEMORY_SEARCH");
      }

      const limit = input.limit === undefined ? 20 : input.limit;

      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        throw new Error("INVALID_MEMORY_LIMIT");
      }

      const domains = input.domains || [];

      if (
        !Array.isArray(domains) ||
        domains.some(domain => !DOMAINS.has(domain))
      ) {
        throw new Error("INVALID_MEMORY_DOMAINS");
      }

      const records = await readRecords(actor);
      const visible = await visibleRecords(actor, records);
      const query = input.query.toLowerCase();

      return visible
        .filter(record => {
          if (domains.length && !domains.includes(record.domain)) {
            return false;
          }

          return JSON.stringify(record.content)
            .toLowerCase()
            .includes(query);
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);
    },

    async health(actor) {
      await checkAccess("health", actor);
      const recordCount = await countStoredRecords();

      return {
        ok: true,
        service: "NIA_SHARED_MEMORY",
        schemaVersion: 1,
        recordCount,
        domains: [...DOMAINS]
      };
    }
  });
}

module.exports = {
  createMemoryService,
  DOMAINS: [...DOMAINS],
  CLASSIFICATIONS: [...CLASSIFICATIONS]
};
