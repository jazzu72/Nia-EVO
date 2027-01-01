"use strict";

function isPlainObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;
}

function createCompatibilityAdapters(options = {}) {
  const service = options.service;
  const resolveActor = options.resolveActor;

  if (
    !service ||
    typeof service.record !== "function" ||
    typeof service.recall !== "function" ||
    typeof service.search !== "function"
  ) {
    throw new Error("SHARED_MEMORY_SERVICE_REQUIRED");
  }

  if (typeof resolveActor !== "function") {
    throw new Error("MEMORY_ACTOR_RESOLVER_REQUIRED");
  }

  async function actorFor(interfaceName, action) {
    const actor = await resolveActor({
      interface: interfaceName,
      action
    });

    if (
      !isPlainObject(actor) ||
      typeof actor.id !== "string" ||
      !actor.id.trim()
    ) {
      throw new Error("MEMORY_ACTOR_REQUIRED");
    }

    return actor;
  }

  async function record(domain, stream, content, source) {
    const actor = await actorFor(domain, "record");

    return service.record({
      domain,
      stream,
      content,
      source,
      classification: "internal"
    }, actor);
  }

  async function recall(domain, stream, limit) {
    const actor = await actorFor(domain, "recall");

    const records = await service.recall({
      domain,
      ...(stream ? { stream } : {}),
      limit
    }, actor);

    return records.map(item => item.content);
  }

  const operational = Object.freeze({
    async append(stream, entry) {
      if (!isPlainObject(entry)) {
        throw new Error("INVALID_OPERATIONAL_MEMORY_ENTRY");
      }

      const content = {
        timestamp: Date.now(),
        ...entry
      };

      await record(
        "operational",
        stream,
        content,
        "legacy-core-memory-adapter"
      );

      return content;
    },

    async read(stream) {
      const entries = await recall("operational", stream, 200);

      // Legacy operational logs are chronological.
      return entries.reverse();
    }
  });

  async function addKnowledgeMemory(entry, importanceDefault) {
    if (!isPlainObject(entry)) {
      throw new Error("INVALID_KNOWLEDGE_MEMORY_ENTRY");
    }

    const content = {
      id: `MEM-${Date.now()}`,
      category: entry.category || "general",
      title: entry.title || "",
      content: entry.content || "",
      importance: entry.importance || importanceDefault,
      ...(Array.isArray(entry.tags) ? { tags: entry.tags } : {}),
      created: new Date().toISOString()
    };

    await record(
      "knowledge",
      "knowledge",
      content,
      "legacy-knowledge-adapter"
    );

    return content;
  }

  async function searchKnowledge(term) {
    if (typeof term !== "string" || !term.trim()) {
      throw new Error("INVALID_KNOWLEDGE_SEARCH");
    }

    const actor = await actorFor("knowledge", "search");

    const records = await service.search({
      query: term,
      domains: ["knowledge"],
      limit: 200
    }, actor);

    return records.map(item => item.content);
  }

  const memoryEngine = Object.freeze({
    addMemory: entry => addKnowledgeMemory(entry, "normal"),
    searchMemory: searchKnowledge,
    allMemory: () => recall("knowledge", "knowledge", 200)
  });

  const knowledgeEngine = Object.freeze({
    addMemory: entry => addKnowledgeMemory(entry, "medium"),
    search: searchKnowledge,
    recent: () => recall("knowledge", "knowledge", 10).then(
      entries => entries.reverse()
    )
  });

  return Object.freeze({
    operational,
    memoryEngine,
    knowledgeEngine
  });
}

module.exports = { createCompatibilityAdapters };
