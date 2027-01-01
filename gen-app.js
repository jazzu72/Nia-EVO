(async () => {
  await require("./tools/load-secrets").loadSecrets();
  const qualifier = require("./aios/grants/qualification-engine");
  const gen = require("./aios/design/grant-application");

  const result = qualifier.filterQualified();
  const grant = result.qualified.find(g => g.lane === "NSF_SBIR_RD") || result.qualified[0];

  console.log("Generating: " + grant.name);
  console.log("Amount:     " + grant.awardAmount);
  console.log("Deadline:   " + (grant.deadline || "rolling"));
  console.log("Funder:     " + grant.funder);
  console.log("");
  console.log("Building all 10 sections...");
  console.log("");

  const app = await gen.generateApplication({
    id: grant.id,
    organization: grant.name,
    title: grant.name,
    lane: grant.lane,
    source: grant.funder,
    amount: parseInt((grant.awardAmount||"0").replace(/[^0-9]/g, "").slice(0, 7)) || 250000,
    probability: 0.7,
    description: grant.technicalFit ? grant.technicalFit.join(", ") : ""
  });

  console.log("═══════════════════════════════════════════════");
  console.log("  Application ID: " + app.application_id);
  console.log("  Sections:       " + app.sections.length);
  console.log("  Total words:    " + app.total_word_count);
  console.log("  Status:         " + app.status);
  console.log("═══════════════════════════════════════════════");
  console.log("");

  app.sections.forEach(s => {
    console.log("── " + s.title.toUpperCase() + " (" + s.word_count + " words · " + s.generator + ") ──");
    console.log("");
    console.log(s.content);
    console.log("");
  });
})();
