// NIA REVENUE ENGINE

const fs = require("fs");

const DB = require("path").resolve(
    process.env.NIA_REVENUE_DEALS_DB ||
    require("path").join(__dirname, "../data/revenue/deals.json")
);



// NIA_REVENUE_METRICS_V1
function load() {
    if (!fs.existsSync(DB)) return [];
    const rows = JSON.parse(fs.readFileSync(DB, "utf8"));
    if (!Array.isArray(rows) || rows.some(row =>
        !row || typeof row !== "object" || Array.isArray(row)
    )) {
        throw new Error("INVALID_REVENUE_STORE");
    }
    return rows;
}


// NIA_VALIDATED_SALES_WRITE_V1
function salesError(message, status) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function save(data) {
    const path = require("path");
    const crypto = require("crypto");
    fs.mkdirSync(path.dirname(DB), { recursive: true });
    const temp = DB + ".tmp-" + crypto.randomUUID();
    try {
        fs.writeFileSync(temp, JSON.stringify(data, null, 2), {
            mode: 0o600,
            flag: "wx"
        });
        fs.renameSync(temp, DB);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
}

function addDeal(deal) {
    if (!deal || typeof deal !== "object" || Array.isArray(deal)) {
        throw salesError("DEAL_REQUIRED", 400);
    }

    const required = [
        "requestId", "sourceId", "sourceRef",
        "company", "service", "nextAction"
    ];

    for (const key of required) {
        if (typeof deal[key] !== "string" ||
            !deal[key].trim() ||
            deal[key].length > 2000) {
            throw salesError("INVALID_FIELD_" + key, 400);
        }
    }

    if (
        (typeof deal.value !== "number" &&
         typeof deal.value !== "string") ||
        String(deal.value).trim() === "" ||
        !Number.isFinite(Number(deal.value)) ||
        Number(deal.value) < 0
    ) {
        throw salesError("INVALID_DEAL_VALUE", 400);
    }

    if (deal.contact != null &&
        (typeof deal.contact !== "string" || deal.contact.length > 1000)) {
        throw salesError("INVALID_CONTACT", 400);
    }

    const snapshot = {
        sourceId: deal.sourceId.trim(),
        sourceRef: deal.sourceRef.trim(),
        company: deal.company.trim(),
        contact: typeof deal.contact === "string" ? deal.contact.trim() : null,
        service: deal.service.trim(),
        value: Number(deal.value),
        nextAction: deal.nextAction.trim()
    };

    const crypto = require("crypto");
    const fingerprint = crypto.createHash("sha256")
        .update(JSON.stringify(snapshot)).digest("hex");
    const requestId = deal.requestId.trim();
    const deals = load();
    const existing = deals.find(row => row.requestId === requestId);

    if (existing) {
        if (existing.requestFingerprint !== fingerprint) {
            throw salesError("REQUEST_ID_CONTENT_CONFLICT", 409);
        }
        return existing;
    }

    if (deals.some(row =>
        row.sourceId === snapshot.sourceId &&
        row.sourceRef === snapshot.sourceRef
    )) {
        throw salesError("SOURCE_RECORD_ALREADY_LINKED", 409);
    }

    const item = Object.assign({}, snapshot, {
        id: "DEAL-" + crypto.randomUUID(),
        requestId,
        requestFingerprint: fingerprint,
        schemaVersion: 1,
        stage: "new",
        created: new Date().toISOString()
    });

    deals.push(item);
    save(deals);
    return item;
}

function pipeline(){

    return load();

}




const connectedSalesVersion = "NIA_CONNECTED_SALES_REPORTING_V1";

function salesSnapshot() {
    const path = require("path");
    const file = path.resolve(
        process.env.NIA_REVENUE_PIPELINE_DB ||
        path.join(__dirname, "../runtime/revenue-pipeline.json")
    );

    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return {
            status: "NOT_INITIALIZED",
            metrics: null,
            nextActions: [],
            executionAuthorized: false
        };
    }

    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.prospects) ||
        !Array.isArray(data.payments)) {
        throw Error("INVALID_SALES_LEDGER");
    }

    const ids = new Set();
    const open = new Set([
        "prospect", "contacted", "interested", "pilot_offered"
    ]);
    const known = new Set([...open, "won", "lost"]);
    const stages = {};
    const nextActions = [];
    let proposed = 0;
    let confirmed = 0;
    let review = 0;

    function money(value) {
        if (typeof value !== "number" ||
            !Number.isFinite(value) || value < 0) {
            throw Error("INVALID_SALES_AMOUNT");
        }
        return value;
    }

    for (const p of data.prospects) {
        if (!p || typeof p.id !== "string" || !p.id.trim() ||
            ids.has(p.id) ||
            typeof p.name !== "string" || !p.name.trim() ||
            typeof p.stage !== "string") {
            throw Error("INVALID_SALES_PROSPECT");
        }
        ids.add(p.id);
        const value = money(p.proposed_price);
        const stage = p.stage.trim().toLowerCase();
        stages[stage] = (stages[stage] || 0) + 1;
        if (!known.has(stage)) review++;

        if (open.has(stage)) {
            proposed += value;
            nextActions.push({
                prospectId: p.id,
                organization: p.name,
                owner: "OWNER",
                preparationOwner: "NIA",
                action: typeof p.next_action === "string" &&
                    p.next_action.trim()
                    ? p.next_action
                    : "Review prospect and record next action",
                due: p.followup || null,
                completionCondition: "Owner records completion evidence",
                executionAuthorized: false
            });
        }
    }

    const references = new Set();
    for (const payment of data.payments) {
        if (!payment || !ids.has(payment.prospect_id) ||
            typeof payment.reference !== "string" ||
            !payment.reference.trim()) {
            throw Error("INVALID_SALES_PAYMENT");
        }
        const value = money(payment.amount);
        if (value <= 0) throw Error("INVALID_SALES_PAYMENT_AMOUNT");

        const ref = payment.reference.trim().toLowerCase();
        if (references.has(ref)) {
            throw Error("DUPLICATE_SALES_PAYMENT_REFERENCE");
        }
        references.add(ref);
        if (payment.status === "owner_confirmed") confirmed += value;
        else review++;
    }

    if (!Number.isFinite(proposed) || !Number.isFinite(confirmed)) {
        throw Error("INVALID_SALES_TOTAL");
    }

    nextActions.sort((a, b) =>
        String(a.due || "9999").localeCompare(String(b.due || "9999")) ||
        a.prospectId.localeCompare(b.prospectId)
    );

    return {
        version: connectedSalesVersion,
        status: review ? "NEEDS_REVIEW" : "VALID",
        source: "revenue-pipeline",
        metrics: {
            prospects: data.prospects.length,
            stages,
            proposedPipelineValue: proposed,
            ownerConfirmedPayments: confirmed,
            paymentRecords: data.payments.length,
            reviewItems: review,
            verifiedCashCollected: null
        },
        nextActions,
        basis: {
            proposedPipelineValue: "Open sales prospects; not revenue",
            ownerConfirmedPayments: "Owner-entered receipts; not independently verified",
            verifiedCashCollected: "Payment-provider reconciliation not connected",
            dealStore: "Excluded from customer-sales totals"
        },
        executionAuthorized: false
    };
}

function dashboard(){

    const deals = load();


    return {

        customerSales: salesSnapshot(),
        totalDeals:
        deals.length,


        pipelineValue:
        deals.reduce(
            (sum,d)=>
            sum + Number(d.value || 0),
            0
        ),


        stages:{

            new:
            deals.filter(
                d=>d.stage==="new"
            ).length,


            contacted:
            deals.filter(
                d=>d.stage==="contacted"
            ).length,


            closed:
            deals.filter(
                d=>d.stage==="closed"
            ).length

        },


        updated:
        new Date().toISOString()

    };

}



module.exports={

    salesSnapshot,
    addDeal,

    pipeline,

    dashboard

};
