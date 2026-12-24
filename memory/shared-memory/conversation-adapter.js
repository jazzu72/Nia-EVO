"use strict";

const CONVERSATIONS_FILE = "runtime/memory/conversations.jsonl";
const DECISIONS_FILE = "runtime/memory/decisions.jsonl";

function createConversationMemoryAdapter(options = {}) {
  const runtime = options.runtime;

  if (
    !runtime ||
    !runtime.service ||
    typeof runtime.service.record !== "function" ||
    typeof runtime.service.recall !== "function" ||
    !runtime.actor ||
    runtime.actor.id !== "house-of-jazzu-owner"
  ) {
    throw new Error("OWNER_MEMORY_RUNTIME_REQUIRED");
  }

  const service = runtime.service;
  const actor = runtime.actor;

  async function append(domain, stream, content) {
    return service.record({
      domain,
      stream,
      content,
      source: "nia-conversation-memory-adapter",
      classification: "confidential"
    }, actor);
  }

  async function recordTurn(role, message, meta) {
    return append("conversation", "conversations", {
      ts: new Date().toISOString(),
      role,
      message: String(message || "").slice(0, 2000),
      meta: meta || null
    });
  }

  async function recordDecision(kind, description, context) {
    return append("executive", "decisions", {
      ts: new Date().toISOString(),
      kind,
      description: String(description || "").slice(0, 500),
      context: context || {}
    });
  }

  function resolveStream(file) {
    if (file === CONVERSATIONS_FILE) {
      return { domain: "conversation", stream: "conversations" };
    }

    if (file === DECISIONS_FILE) {
      return { domain: "executive", stream: "decisions" };
    }

    throw new Error("UNSUPPORTED_LEGACY_MEMORY_STREAM");
  }

  async function readRecent(file, days) {
    const target = resolveStream(file);
    const windowDays = days || 90;
    const cutoff = Date.now() - windowDays * 86400000;

    const records = await service.recall({
      domain: target.domain,
      stream: target.stream,
      limit: 200
    }, actor);

    return records
      .map(record => record.content)
      .filter(entry => {
        const timestamp = Date.parse(entry.ts);
        return Number.isFinite(timestamp) && timestamp >= cutoff;
      })
      .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  }

  async function buildMemoryBlock(days) {
    const windowDays = days || 90;

    const [convos, decisions] = await Promise.all([
      readRecent(CONVERSATIONS_FILE, windowDays),
      readRecent(DECISIONS_FILE, windowDays)
    ]);

    if (!convos.length && !decisions.length) return "";

    const recentChats = convos.slice(-10).map(c =>
      "- [" + c.ts.slice(0, 10) + "] " +
      c.role + ": " + String(c.message || "").slice(0, 120)
    ).join("\n");

    const recentDecisions = decisions.slice(-15).map(d =>
      "- [" + d.ts.slice(0, 10) + "] " +
      d.kind + ": " + d.description
    ).join("\n");

    return [
      "RECENT CONVERSATION (last 10 turns):",
      recentChats || "(none)",
      "",
      "RECENT DECISIONS (" + decisions.length +
        " in last " + windowDays + " days):",
      recentDecisions || "(none)"
    ].join("\n");
  }

  return Object.freeze({
    recordTurn,
    recordDecision,
    readRecent,
    buildMemoryBlock
  });
}

module.exports = Object.freeze({ createConversationMemoryAdapter });
