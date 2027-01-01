"use strict";

function formatBriefAsMarkdown(brief) {
  const lines = [
    `# Executive Brief: ${brief.topic}`,
    "",
    `* **Identity:** ${brief.identity}`,
    `* **Generated At:** ${new Date(brief.generatedAt).toISOString()}`,
    ""
  ];

  const section = (title, items, render = (item) => `- ${typeof item === "string" ? item : JSON.stringify(item)}`) => {
    lines.push(`## ${title}`);
    if (!items || items.length === 0) {
      lines.push("- None recorded");
    } else {
      for (const item of items) lines.push(render(item));
    }
    lines.push("");
  };

  section("Verified Facts", brief.verified_facts, (f) => `- [${f.sourceId}] **${f.title}** (${f.domain})`);
  section("Estimates", brief.estimates);
  section("Assumptions", brief.assumptions);
  section("Forecasts", brief.forecasts);
  section("Recommendations", brief.recommendations, (r) =>
    [
      `- **Objective:** ${r.objective}`,
      `  - Evidence: ${Array.isArray(r.supportingEvidence) ? r.supportingEvidence.join("; ") : r.supportingEvidence}`,
      `  - Impact: ${r.expectedImpact}`,
      `  - Cost: ${r.estimatedCost}`,
      `  - Risks: ${Array.isArray(r.risks) ? r.risks.join("; ") : r.risks}`,
      `  - Confidence: ${r.confidence}`,
      `  - Next Action: ${r.recommendedNextAction}`,
      `  - Owner Decision Required: ${r.requiredOwnerDecision}`
    ].join("\n")
  );
  section("Unknown Information", brief.unknowns);

  return lines.join("\n").trim() + "\n";
}

module.exports = { formatBriefAsMarkdown };
