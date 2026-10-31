
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const version = "NIA_LINKED_PROPOSALS_V1";

function proposalPath() {
    return path.resolve(process.env.NIA_PROPOSALS_DB ||
        path.join(__dirname, "../../data/revenue/proposals.json"));
}

function pipelinePath() {
    return path.resolve(process.env.NIA_REVENUE_PIPELINE_DB ||
        path.join(__dirname, "../../runtime/revenue-pipeline.json"));
}

function error(code, status = 400) {
    return Object.assign(new Error(code), { status });
}

function list() {
    let text;
    try {
        text = fs.readFileSync(proposalPath(), "utf8");
    } catch (e) {
        if (e.code === "ENOENT") return [];
        throw error("PROPOSAL_STORE_UNAVAILABLE", 500);
    }

    let rows;
    try { rows = JSON.parse(text); } catch {
        throw error("INVALID_PROPOSAL_STORE", 500);
    }

    if (!Array.isArray(rows) ||
        rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
        throw error("INVALID_PROPOSAL_STORE", 500);
    }
    return rows;
}

function createProposal(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw error("PROPOSAL_INPUT_REQUIRED");
    }

    for (const field of ["prospectId", "scope", "currency", "deliveryTerms"]) {
        if (typeof data[field] !== "string" ||
            !data[field].trim() || data[field].length > 10000) {
            throw error("INVALID_FIELD_" + field);
        }
    }

    if (typeof data.value !== "number" ||
        !Number.isFinite(data.value) || data.value <= 0 ||
        !Number.isSafeInteger(Math.round(data.value * 100)) ||
        Math.abs(data.value * 100 - Math.round(data.value * 100)) > 0.000001) {
        throw error("EXPLICIT_POSITIVE_PRICE_WITH_TWO_DECIMALS_REQUIRED");
    }

    let ledger;
    try {
        ledger = JSON.parse(fs.readFileSync(pipelinePath(), "utf8"));
    } catch {
        throw error("SALES_LEDGER_UNAVAILABLE", 500);
    }

    if (!ledger || !Array.isArray(ledger.prospects)) {
        throw error("INVALID_SALES_LEDGER", 500);
    }

    const matches = ledger.prospects.filter(p =>
        p && p.id === data.prospectId
    );

    if (matches.length !== 1) {
        throw error("EXACT_UNIQUE_PROSPECT_REQUIRED");
    }

    const prospect = matches[0];
    const offer = prospect.offer_snapshot;

    if (["won", "lost"].includes(prospect.stage)) {
        throw error("PROSPECT_NOT_OPEN", 409);
    }

    if (typeof prospect.name !== "string" || !prospect.name.trim() ||
        !offer || typeof offer !== "object" || Array.isArray(offer) ||
        typeof offer.id !== "string" || offer.id !== prospect.offer_id ||
        typeof offer.name !== "string" || !offer.name.trim() ||
        typeof offer.currency !== "string" ||
        data.currency !== offer.currency) {
        throw error("VALID_LINKED_OFFER_AND_MATCHING_CURRENCY_REQUIRED");
    }

    const rows = list();
    const previous = rows.filter(row =>
        row.schemaVersion === 1 && row.prospectId === prospect.id
    );

    if (previous.some(row =>
        !Number.isSafeInteger(row.revision) || row.revision < 1
    )) {
        throw error("INVALID_PROPOSAL_REVISION", 500);
    }

    const revision = previous.reduce(
        (max, row) => Math.max(max, row.revision), 0
    ) + 1;

    if (!Number.isSafeInteger(revision)) {
        throw error("INVALID_PROPOSAL_REVISION", 500);
    }

    const proposal = {
        id: "PROP-" + crypto.randomUUID(),
        schemaVersion: 1,
        implementation: version,
        prospectId: prospect.id,
        revision,
        company: prospect.name,
        service: offer.name,
        offerId: prospect.offer_id,
        offerSnapshot: JSON.parse(JSON.stringify(offer)),
        scope: data.scope.trim(),
        value: data.value,
        currency: data.currency,
        deliveryTerms: data.deliveryTerms.trim(),
        status: "draft",
        ownerApproval: null,
        customerAcceptance: null,
        paymentStatus: "NOT_COLLECTED_BY_THIS_WORKFLOW",
        executionAuthorized: false,
        created: new Date().toISOString()
    };

    proposal.contentHash = crypto.createHash("sha256")
        .update(JSON.stringify(proposal)).digest("hex");

    rows.push(proposal);

    const file = proposalPath();
    const tmp = file + ".tmp-" + crypto.randomUUID();

    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
        fs.writeFileSync(tmp, JSON.stringify(rows, null, 2), {
            flag: "wx", mode: 0o600
        });
        fs.renameSync(tmp, file);
    } finally {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }

    return proposal;
}

module.exports = { createProposal, list };
