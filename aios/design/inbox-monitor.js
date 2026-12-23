/*
  NIA INBOX MONITOR — reads replies, drafts responses, queues for approval
  Runs every 30 minutes. Marks processed messages read.
  Every reply draft waits for owner approval before sending.
*/

const fs = require("fs");
const path = require("path");

const INBOX_DIR = "runtime/inbox";
const PENDING_FILE = path.join(INBOX_DIR, "pending.json");
const PROCESSED_FILE = path.join(INBOX_DIR, "processed.json");

function ensure() {
  if (!fs.existsSync(INBOX_DIR)) fs.mkdirSync(INBOX_DIR, { recursive: true });
}

function loadPending() {
  ensure();
  try { return JSON.parse(fs.readFileSync(PENDING_FILE, "utf8")); }
  catch (e) { return { items: [] }; }
}

function savePending(p) {
  ensure();
  fs.writeFileSync(PENDING_FILE, JSON.stringify(p, null, 2));
}

function loadProcessed() {
  ensure();
  try { return JSON.parse(fs.readFileSync(PROCESSED_FILE, "utf8")); }
  catch (e) { return { ids: [] }; }
}

function saveProcessed(p) {
  ensure();
  fs.writeFileSync(PROCESSED_FILE, JSON.stringify(p, null, 2));
}

function loadContacts() {
  try {
    const c = JSON.parse(fs.readFileSync("data/contacts/contacts.json", "utf8"));
    const all = [].concat(c.grants || [], c.businesses || []);
    return all.map(x => (x.email || "").toLowerCase()).filter(Boolean);
  } catch (e) { return []; }
}

async function draftReply(originalFrom, originalSubject, originalBody) {
  const llm = require("../../tools/llm");
  const prompt = [
    "You are Nia, executive AI at House of Jazzu LLC (Norfolk, Virginia).",
    "A funder or prospect just replied to our outreach. Draft a professional response.",
    "",
    "Rules:",
    "- Be direct and warm. 2-4 short paragraphs.",
    "- If they ask for information, provide what we have or say we will follow up.",
    "- If they offer a next step, accept it and confirm.",
    "- Sign as Nia, Executive AI, House of Jazzu LLC.",
    "- Sign with: 757-339-9245 · lesane1972@gmail.com",
    "- Never promise anything about money movement or contract signing.",
    "",
    "ORIGINAL MESSAGE FROM: " + originalFrom,
    "SUBJECT: " + originalSubject,
    "",
    "THEIR REPLY:",
    originalBody.slice(0, 1500),
    "",
    "Write the response. Just the body, no subject line."
  ].join("\n");

  const result = await llm.generate(prompt, () => {
    return "Thank you for your reply. We will follow up shortly with next steps.\n\nNia\nExecutive AI, House of Jazzu LLC\n757-339-9245 · lesane1972@gmail.com";
  });

  return result.text;
}

async function checkInbox() {
  const Imap = require("imap");
  const { simpleParser } = require("mailparser");

  const user = process.env.IMAP_USER || process.env.GMAIL_USER || "lesane1972@gmail.com";
  const pass = process.env.IMAP_PASSWORD || process.env.GMAIL_APP_PASSWORD;
  const host = process.env.IMAP_HOST || "imap.gmail.com";

  if (!pass) return { ok: false, error: "IMAP_PASSWORD not set" };

  return new Promise((resolve) => {
    const imap = new Imap({ user, password: pass, host, port: 993, tls: true, tlsOptions: { rejectUnauthorized: true, servername: host } });
    const results = { scanned: 0, matched: 0, drafted: 0, errors: [] };

    imap.once("ready", () => {
      imap.openBox("INBOX", false, (err) => {
        if (err) { results.errors.push(err.message); imap.end(); return; }

        // Search unread messages
        imap.search(["UNSEEN"], (err, uids) => {
          if (err || !uids || !uids.length) { imap.end(); return; }

          const f = imap.fetch(uids, { bodies: "", markSeen: true });
          const contacts = loadContacts();
          const processed = loadProcessed();

          f.on("message", (msg, seqno) => {
            results.scanned++;
            msg.on("body", (stream) => {
              simpleParser(stream, async (err, parsed) => {
                if (err) { results.errors.push(err.message); return; }
                const from = (parsed.from && parsed.from.value && parsed.from.value[0] && parsed.from.value[0].address || "").toLowerCase();
                const subject = parsed.subject || "(no subject)";
                const body = parsed.text || "";

                // Only handle replies from known contacts
                if (contacts.indexOf(from) === -1) return;
                results.matched++;

                // Skip if already processed
                const msgId = parsed.messageId || (from + "|" + subject + "|" + body.slice(0, 50));
                if (processed.ids.indexOf(msgId) !== -1) return;

                // Draft reply
                draftReply(from, subject, body).then((replyText) => {
                  const item = {
                    id: "INB-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
                    from: from,
                    subject: subject,
                    received_body: body.slice(0, 2000),
                    received_at: (parsed.date || new Date()).toISOString(),
                    draft_reply: replyText,
                    status: "PENDING_OWNER_APPROVAL",
                    created_at: new Date().toISOString()
                  };
                  const p = loadPending();
                  p.items.push(item);
                  savePending(p);

                  processed.ids.push(msgId);
                  saveProcessed(processed);

                  results.drafted++;
                });
              });
            });
          });

          f.once("end", () => {
            setTimeout(() => imap.end(), 3000);
          });
        });
      });
    });

    imap.once("error", (err) => { results.errors.push(err.message); resolve(results); });
    imap.once("end", () => { resolve(results); });
    imap.connect();
  });
}

function listPending() {
  return loadPending().items.filter(i => i.status === "PENDING_OWNER_APPROVAL");
}

async function approveReply(id) {
  const p = loadPending();
  const item = p.items.find(i => i.id === id);
  if (!item) return { ok: false, error: "not_found" };
  if (item.status !== "PENDING_OWNER_APPROVAL") return { ok: false, error: "already_handled" };

  const exec = require("./executive-actions");
  const r = await exec.sendViaGmail({
    to: [item.from],
    subject: "Re: " + item.subject,
    body: item.draft_reply,
    reply_to: process.env.GMAIL_USER || "lesane1972@gmail.com"
  });

  if (r.ok) {
    item.status = "SENT";
    item.sent_at = new Date().toISOString();
    item.sent_message_id = r.id;
    savePending(p);
  }
  return Object.assign({ ok: r.ok, item: item }, r);
}

function rejectReply(id, reason) {
  const p = loadPending();
  const item = p.items.find(i => i.id === id);
  if (!item) return { ok: false, error: "not_found" };
  item.status = "REJECTED";
  item.rejected_reason = reason || "owner_decision";
  item.rejected_at = new Date().toISOString();
  savePending(p);
  return { ok: true, item: item };
}

module.exports = { checkInbox, listPending, approveReply, rejectReply };
