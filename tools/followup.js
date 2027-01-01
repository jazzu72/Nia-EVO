const fs = require("fs"), crypto = require("crypto");
{
  const SALT = Buffer.from("nia-capital-os-v1");
  const raw = fs.readFileSync("secrets.enc");
  const b = !raw.includes(0) && /^[A-Za-z0-9+/=\s]+$/.test(raw.toString("ascii"));
  const p = b ? Buffer.from(raw.toString("ascii").replace(/\s/g,""), "base64") : raw;
  const k = crypto.scryptSync(process.env.NIA_MASTER_PASSWORD, SALT, 32);
  const d = crypto.createDecipheriv("aes-256-gcm", k, p.slice(0,12));
  d.setAuthTag(p.slice(12,28));
  const t = Buffer.concat([d.update(p.slice(28)), d.final()]).toString("utf8");
  const g = name => t.match(new RegExp("^" + name + "=(.*)$", "m"))?.[1];
  process.env.GMAIL_USER = g("GMAIL_USER") || g("IMAP_USER") || "lesane1972@gmail.com";
  process.env.GMAIL_APP_PASSWORD = (g("GMAIL_APP_PASSWORD") || g("IMAP_PASSWORD") || "").replace(/\s+/g, "");
}
const DRY = !process.argv.includes("--send");
const { sendViaGmail } = require("../aios/design/executive-actions");
const FILE = "data/revenue/live-deals.json";
const today = new Date().toISOString().slice(0,10);

function body(org) {
  return [
    "Hi,",
    "",
    "Following up on my note from last week about House of Jazzu. I know inboxes get busy.",
    "",
    "If this isn't the right fit for " + org + ", a pointer to whoever on your team might be would be much appreciated. If it is, would a 15-minute call work?",
    "",
    "Thanks for your time.",
    "",
    "— Jason Lesane",
    "House of Jazzu — Norfolk, VA"
  ].join("\n");
}

(async () => {
  const deals = JSON.parse(fs.readFileSync(FILE, "utf8"));
  console.log("date:", today, "| mode:", DRY ? "DRY-RUN" : "LIVE", "| deals:", deals.length);
  let due = 0, sent = 0;
  for (const d of deals) {
    const s = d.status || "awaiting";
    let target = null, next = null;
    if (s === "awaiting" && d.followup_day5 && today >= d.followup_day5) { target = d.followup_day5; next = "followed_up_5"; }
    else if (s === "followed_up_5" && d.followup_day10 && today >= d.followup_day10) { target = d.followup_day10; next = "followed_up_10"; }
    else { console.log("  skip  " + d.org + "  status=" + s + "  next=" + (d.followup_day5||"-")); continue; }
    due++;
    const subject = "Re: " + (d.subject || "House of Jazzu — Funding Inquiry");
    const text = body(d.org);
    if (DRY) {
      console.log("  DUE   " + d.email + "   (" + target + ")");
      console.log("    subj: " + subject);
      console.log("    body: " + text.split("\n").length + " lines");
    } else {
      const r = await sendViaGmail({ to: d.email, subject, body: text, reply_to: process.env.GMAIL_USER });
      console.log("  " + (r.ok ? "SENT " : "FAIL ") + d.email + "  " + (r.id || r.error));
      if (r.ok) { d.status = next; d.followed_up_at = new Date().toISOString(); sent++; }
    }
  }
  if (!DRY && sent) fs.writeFileSync(FILE, JSON.stringify(deals, null, 2));
  console.log("\nsummary: due=" + due + " sent=" + sent + (DRY ? "  (dry-run, nothing sent)" : ""));
})();
