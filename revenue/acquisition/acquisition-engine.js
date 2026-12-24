const path = require("path");
const fs = require("fs");

const PROSPECT_DB = "data/revenue/prospects.json";

function load(){
    if(!fs.existsSync(PROSPECT_DB)){
        fs.mkdirSync("data/revenue",{recursive:true});
        fs.writeFileSync(PROSPECT_DB,"[]");
    }

    return JSON.parse(fs.readFileSync(PROSPECT_DB,"utf8"));
}

function addProspect(data){
    const prospects=load();

    const sourceId=String(data.source_id || "").trim();
    const url=String(data.url || "").trim();

    const duplicate=prospects.find(p =>
        (sourceId && String(p.source_id || "")===sourceId) ||
        (url && String(p.url || "")===url)
    );

    if(duplicate) return duplicate;

    const title=String(
        data.name ||
        data.title ||
        data.company ||
        "Unknown Opportunity"
    ).trim();

    const prospect={
        id: sourceId
            ? "RSS-"+Buffer.from(sourceId).toString("base64url").slice(0,40)
            : "PROS-"+Date.now(),

        name:title,
        title:title,

        company:String(data.company || title).trim(),
        contact:String(data.contact || "").trim(),

        industry:String(
            data.industry ||
            data.category ||
            "Unknown"
        ).trim(),

        category:String(
            data.category ||
            data.type ||
            "business_opportunity"
        ).trim(),

        type:String(
            data.type ||
            "opportunity"
        ).trim(),

        source:String(
            data.source ||
            "manual"
        ).trim(),

        source_id:sourceId || null,

        description:String(
            data.description || ""
        ).trim(),

        url:url || null,

        estimatedValue:
            Number(data.value ?? data.estimatedValue) || 0,

        status:String(
            data.status || "new"
        ).trim(),

        score:Number.isFinite(Number(data.score))
            ? Number(data.score)
            : calculateScore(data),

        created:new Date().toISOString(),

        discovered_at:data.discovered_at || null
    };

    prospects.push(prospect);

    fs.mkdirSync(path.dirname(PROSPECT_DB),{recursive:true});
    fs.writeFileSync(
        PROSPECT_DB,
        JSON.stringify(prospects,null,2)
    );

    return prospect;
}

function calculateScore(data){
    let score = 0;
    const value = Number(data.value ?? data.estimatedValue) || 0;
    const contact = String(data.contact || '').trim();
    const url = String(data.url || '').trim();
    const description = String(data.description || '').trim();
    const industry = String(data.industry || data.category || '').trim();
    const source = String(data.source || '').trim().toLowerCase();

    // Economic value
    if (value >= 25000) score += 35;
    else if (value >= 10000) score += 30;
    else if (value >= 5000) score += 25;
    else if (value >= 2500) score += 15;
    else if (value >= 1000) score += 8;

    // Contactability
    if (contact) score += 20;
    if (/@/.test(contact)) score += 5;
    if (url) score += 10;

    // Evidence quality
    if (description.length >= 120) score += 10;
    else if (description.length >= 50) score += 6;
    else if (description.length >= 20) score += 3;

    // Specificity
    if (industry && industry.toLowerCase() !== 'unknown') score += 8;
    if (String(data.company || '').trim()) score += 5;

    // Source quality
    if (/official|verified|referral|inbound|crm|rss/.test(source)) score += 7;

    return Math.min(100, score);
}

function classifyScore(score){
    const n = Number(score) || 0;
    return n >= 80 ? 'HOT' : n >= 60 ? 'WARM' : 'COLD';
}

function rescoreAll(){
    const prospects = load();
    const counts = { HOT: 0, WARM: 0, COLD: 0 };

    for (const prospect of prospects) {
        prospect.score = calculateScore(prospect);
        prospect.priority = classifyScore(prospect.score);
        prospect.temperature = classifyScore(prospect.score);
        counts[prospect.priority]++;
    }

    fs.writeFileSync(PROSPECT_DB, JSON.stringify(prospects, null, 2));
    return { total: prospects.length, counts };
}

function topProspects(limit=10){
    return load()
        .sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0))
        .slice(0,Number(limit)||10);
}

module.exports={
  addProspect,
  topProspects,
  calculateScore,
  classifyScore,
  rescoreAll
};