"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const filename = path.resolve("funding-engine/funding-discovery-engine.js");
const source = fs.readFileSync(filename, "utf8");

function profile() {
  return {
    organization: { name: "House of Jazzu" },
    ownerControls: { mode: "OWNER_REVIEW_ONLY" },
    targetSponsors: {
      corporateProgramKeywords: ["Synthetic corporate funding program"],
      geographyPriority: ["Synthetic geography"],
      industries: ["Synthetic industry"]
    },
    impactThemes: ["Synthetic impact theme"]
  };
}

function fixture(value) {
  let reads = 0;
  const module = { exports: {} };
  const blockedNetwork = {
    get() {
      throw new Error("NETWORK_FORBIDDEN_IN_PLANNING_TEST");
    }
  };

  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    __dirname: path.dirname(filename),
    require(name) {
      if (name === "../tools/vault-helpers") {
        return {
          readVaultJSON() {
            reads += 1;
            return JSON.parse(JSON.stringify(value));
          }
        };
      }
      if (name === "path") return path;
      if (name === "https" || name === "http") return blockedNetwork;
      if (name === "fs") {
        return new Proxy({}, {
          get() {
            throw new Error("DIRECT_FILESYSTEM_ACCESS_FORBIDDEN");
          }
        });
      }
      throw new Error("UNEXPECTED_TEST_DEPENDENCY: " + name);
    }
  }, { filename });

  return {
    engine: module.exports,
    reads: () => reads
  };
}

test("discovery uses one profile snapshot and preserves existing query context", async () => {
  const f = fixture(profile());
  const plan = await f.engine.discover();

  assert.equal(f.reads(), 1, "discover must read the profile exactly once");
  assert.equal(plan.organization, "House of Jazzu");
  assert.equal(plan.mode, "OWNER_REVIEW_ONLY");
  assert.ok(Array.isArray(plan.searchPlan));

  const existing = plan.searchPlan.find(
    item => item.query === "Synthetic corporate funding program"
  );
  assert.ok(existing, "preserve the existing corporate query");
  assert.equal(existing.geography[0], "Synthetic geography");
  assert.equal(existing.industries[0], "Synthetic industry");
  assert.equal(existing.impactThemes[0], "Synthetic impact theme");
  assert.equal(plan.safety.submissionAllowed, false);
  assert.equal(plan.safety.moneyMovementAllowed, false);
  assert.equal(plan.safety.ownerApprovalRequired, true);
});

test("discovery itself rejects another organization", async () => {
  const value = profile();
  value.organization.name = "Different synthetic organization";
  const f = fixture(value);
  await assert.rejects(() => f.engine.discover());
});

test("discovery itself rejects non-owner-review mode", async () => {
  const value = profile();
  value.ownerControls.mode = "AUTOMATIC";
  const f = fixture(value);
  await assert.rejects(() => f.engine.discover());
});


test("discovery orders contextual grant research before corporate programs", async () => {
  const f = fixture(profile());
  const plan = await f.engine.discover();

  assert.equal(f.reads(), 1);

  const grants = plan.searchPlan.filter(
    item => item.researchLane === "GRANTS"
  );
  const corporate = plan.searchPlan.filter(
    item => item.researchLane === "CORPORATE_PROGRAMS"
  );

  assert.ok(grants.length > 0, "grant research must be present");
  assert.equal(corporate.length, 1, "retain the existing corporate query");
  assert.equal(
    corporate[0].query,
    "Synthetic corporate funding program"
  );

  assert.equal(
    plan.searchPlan.length,
    grants.length + corporate.length,
    "every query must have an explicit research lane"
  );

  const firstCorporate = plan.searchPlan.findIndex(
    item => item.researchLane === "CORPORATE_PROGRAMS"
  );
  assert.equal(firstCorporate, grants.length);
  assert.ok(
    plan.searchPlan.slice(0, firstCorporate).every(
      item => item.researchLane === "GRANTS"
    ),
    "all grant queries must precede corporate queries"
  );

  for (const item of grants) {
    assert.match(item.query, /\bgrants?\b/i);
    assert.ok(item.query.includes("Synthetic industry"));
    assert.ok(item.query.includes("Synthetic geography"));
    assert.equal(item.geography[0], "Synthetic geography");
    assert.equal(item.industries[0], "Synthetic industry");
    assert.equal(item.impactThemes[0], "Synthetic impact theme");
  }

  assert.equal(plan.safety.submissionAllowed, false);
  assert.equal(plan.safety.automaticApprovalAllowed, false);
  assert.equal(plan.safety.ownerApprovalRequired, true);
});


test("discovery rejects malformed corporate keywords", async () => {
  for (const keywords of [undefined, null, "not-an-array", [null], [" "]]) {
    const value = profile();
    value.targetSponsors.corporateProgramKeywords = keywords;

    await assert.rejects(
      () => fixture(value).engine.discover(),
      { message: "INVALID_DISCOVERY_SEARCH_PLAN" }
    );
  }
});

test("discovery rejects missing or malformed industry and geography context", async () => {
  for (const field of ["industries", "geographyPriority"]) {
    for (const invalid of [undefined, null, [], "not-an-array", [null], [" "]]) {
      const value = profile();
      value.targetSponsors[field] = invalid;

      await assert.rejects(
        () => fixture(value).engine.discover(),
        { message: "INVALID_DISCOVERY_RESEARCH_CONTEXT" }
      );
    }
  }
});

test("discovery deduplicates trimmed grant queries and retains corporate wording", async () => {
  const value = profile();
  value.targetSponsors.industries = [
    "Synthetic industry",
    " Synthetic industry "
  ];
  value.targetSponsors.geographyPriority = [
    "Synthetic geography",
    " Synthetic geography "
  ];

  const f = fixture(value);
  const plan = await f.engine.discover();
  const grants = plan.searchPlan.filter(
    item => item.researchLane === "GRANTS"
  );
  const corporate = plan.searchPlan.filter(
    item => item.researchLane === "CORPORATE_PROGRAMS"
  );

  assert.equal(f.reads(), 1);
  assert.equal(grants.length, 1);
  assert.equal(
    grants[0].query,
    "Synthetic industry grants Synthetic geography"
  );
  assert.equal(corporate.length, 1);
  assert.equal(corporate[0].query, value.targetSponsors.corporateProgramKeywords[0]);
});
