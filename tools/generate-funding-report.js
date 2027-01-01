const fs = require("fs");

const a = JSON.parse(fs.readFileSync("data/funding-review-queue.json", "utf8"));

const lines = [
  "# NIA FUNDING REVIEW QUEUE",
  "",
  `Generated: ${new Date().toISOString()}`,
  `Items: ${a.length}`,
  ""
];

for (const type of ["GRANT","FUNDING","EDUCATION","NEWS"]) {
  lines.push(`## ${type}`);
  lines.push("");
  for (const x of a.filter(x => x.type === type)) {
    lines.push(`### ${x.queueId} — ${x.subject}`);
    lines.push(`- Sender: ${x.from}`);
    lines.push(`- Date: ${x.date}`);
    lines.push(`- Priority: ${x.priority}`);
    lines.push(`- Action: ${x.nextAction}`);
    lines.push(`- Status: ${x.status}`);
    lines.push("");
  }
}

const out = "data/funding-review-queue.md";
fs.writeFileSync(out, lines.join("\n"));

console.log("NIA FUNDING REPORT: CREATED");
console.log("FILE:", out);
console.log("ITEMS:", a.length);
for (const type of ["GRANT","FUNDING","EDUCATION","NEWS"])
  console.log(`${type}:`, a.filter(x => x.type === type).length);
