// ============================================================
// NIA CAPITAL OS - SERVER WATSON
// Clean Production Runtime
// ============================================================

const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config();

const { requireOwnerAuth } = require("./owner-auth-middleware");

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "127.0.0.1";

// NIA_OWNER_AUTH_GUARD_V2 — protect every owner route.
app.use("/api/owner", requireOwnerAuth);


// ============================================================
// MIDDLEWARE
// ============================================================


app.get("/api/owner/funding/action-queue",(req,res)=>{
  const fs=require("fs");
  try{
    const file="data/funding/owner-funding-action-queue.json";
    if(!fs.existsSync(file))
      return res.status(404).json({
        ok:false,
        error:"OWNER_FUNDING_ACTION_QUEUE_NOT_FOUND"
      });

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      operatingState:"Virginia",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      summary:data.summary||{},
      candidates:Array.isArray(data.candidates)?data.candidates:[],
      nextStage:data.nextStage||null,
      safety:{
        neverInferEligibility:true,
        neverInventFundingAmounts:true,
        neverInventDeadlines:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  }catch(err){
    console.error("[OWNER_FUNDING_ACTION_QUEUE_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"OWNER_FUNDING_ACTION_QUEUE_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/application-packages",(req,res)=>{
  const fs=require("fs");
  try{
    const file="data/funding/capital-application-packages.json";
    if(!fs.existsSync(file))
      return res.status(404).json({ok:false,error:"CAPITAL_APPLICATION_PACKAGES_NOT_FOUND"});

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      operatingState:"Virginia",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      summary:data.summary||{},
      nextStage:data.nextStage||null,
      packages:Array.isArray(data.packages)?data.packages:[],
      safety:{
        neverInventEligibility:true,
        neverInventFundingAmounts:true,
        neverInventDeadlines:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  }catch(err){
    console.error("[CAPITAL_APPLICATION_PACKAGES_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"CAPITAL_APPLICATION_PACKAGES_READ_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/capital-revenue-cycle", (req,res)=>{
  try{
    const fs=require("fs");
    const path=require("path");
    const file=path.join(process.cwd(),"data/funding/capital-revenue-cycle.json");
    if(!fs.existsSync(file)) return res.status(404).json({ok:false,error:"CAPITAL_REVENUE_CYCLE_MISSING"});
    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    res.json({ok:true,...data});
  }catch(e){
    res.status(500).json({ok:false,error:"CAPITAL_REVENUE_CYCLE_READ_FAILED",message:e.message});
  }
});

app.get("/api/owner/funding/discovery-policy", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/funding-discovery-policy.json";

    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"FUNDING_DISCOVERY_POLICY_NOT_FOUND"
      });
    }

    const policy=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      operatingState:"Virginia",
      mode:"OWNER_REVIEW_ONLY",
      version:policy.version||"1.0",
      policy,
      safety:{
        neverInventEligibility:true,
        neverInventFundingAmounts:true,
        neverInventDeadlines:true,
        neverInferVirginiaEligibility:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  } catch(err) {
    console.error("[FUNDING_DISCOVERY_POLICY_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"FUNDING_DISCOVERY_POLICY_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/evidence-review", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/official-evidence-review.json";

    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"OFFICIAL_EVIDENCE_REVIEW_NOT_FOUND"
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      operatingState:"Virginia",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      total:data.total||0,
      review:Array.isArray(data.review) ? data.review : [],
      safety:{
        neverInferEligibility:true,
        neverInventEvidence:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  } catch(err) {
    console.error("[OFFICIAL_EVIDENCE_REVIEW_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"OFFICIAL_EVIDENCE_REVIEW_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/geographic-verification", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/geographic-verification-workbench.json";

    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"GEOGRAPHIC_VERIFICATION_WORKBENCH_NOT_FOUND"
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      operatingState:"Virginia",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      total:data.total||0,
      workbench:Array.isArray(data.workbench)
        ? data.workbench
        : [],
      safety:{
        neverInferEligibility:true,
        neverInventGeography:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  } catch(err) {
    console.error("[GEOGRAPHIC_VERIFICATION_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"GEOGRAPHIC_VERIFICATION_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/decision-queue", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/owner-funding-decision-queue.json";

    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"OWNER_FUNDING_DECISION_QUEUE_NOT_FOUND"
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      registryId:data.registryId||null,
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      total:data.total||0,
      queue:Array.isArray(data.queue) ? data.queue : [],
      safety:{
        neverInventEligibility:true,
        neverAutoSubmit:true,
        neverAutoSign:true,
        neverMoveMoney:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false
      }
    });
  } catch(err) {
    console.error("[OWNER_FUNDING_QUEUE_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"OWNER_FUNDING_QUEUE_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/business-fit", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/business-fit-workbench.json";

    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"BUSINESS_FIT_WORKBENCH_NOT_FOUND"
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      registryId:data.registryId||null,
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      registryVerification:data.registryVerification||"UNKNOWN",
      total:data.total||0,
      opportunities:Array.isArray(data.opportunities)
        ? data.opportunities
        : [],
      safety:{
        registryIsAuthoritative:true,
        neverInventLegalFacts:true,
        neverInventEligibility:true,
        automatedEligibilityDecision:false,
        opportunitySpecificEligibilityRequired:true,
        legalEntityVerificationRequired:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false
      }
    });
  } catch(err) {
    console.error("[BUSINESS_FIT_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"BUSINESS_FIT_WORKBENCH_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/business/registry", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/business/house-of-jazzu-business-registry.json";
    if(!fs.existsSync(file)){
      return res.status(404).json({
        ok:false,
        error:"BUSINESS_REGISTRY_NOT_FOUND"
      });
    }

    const registry=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      registry,
      safety:{
        singleSourceOfTruth:true,
        neverInventLegalFacts:true,
        neverInventEligibility:true,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true,
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false
      }
    });
  } catch(err) {
    console.error("[BUSINESS_REGISTRY_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"BUSINESS_REGISTRY_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/workbench", (req,res) => {
  const fs=require("fs");
  try {
    const file="data/funding/verification-workbench.json";

    if(!fs.existsSync(file)){
      return res.json({
        ok:true,
        organization:"House of Jazzu",
        mode:"OWNER_REVIEW_ONLY",
        total:0,
        opportunities:[],
        safety:{
          submissionAllowed:false,
          signingAllowed:false,
          financialExecutionAllowed:false,
          moneyMovementAllowed:false,
          automaticApprovalAllowed:false,
          ownerApprovalRequired:true,
          ownerSignatureRequired:true
        }
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      generatedAt:data.generatedAt||null,
      total:data.total||0,
      statusCounts:data.statusCounts||{},
      opportunities:Array.isArray(data.opportunities)
        ? data.opportunities
        : [],
      safety:{
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true
      }
    });
  }catch(err){
    console.error("[FUNDING_WORKBENCH_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"FUNDING_WORKBENCH_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/verification", (req,res) => {
  const fs=require("fs");

  try {
    const file="data/funding/verification-queue.json";

    if(!fs.existsSync(file)){
      return res.json({
        ok:true,
        organization:"House of Jazzu",
        mode:"OWNER_REVIEW_ONLY",
        total:0,
        counts:{},
        opportunities:[],
        safety:{
          submissionAllowed:false,
          signingAllowed:false,
          financialExecutionAllowed:false,
          moneyMovementAllowed:false,
          automaticApprovalAllowed:false,
          ownerApprovalRequired:true,
          ownerSignatureRequired:true
        }
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      mode:"OWNER_REVIEW_ONLY",
      version:data.version||"1.0",
      generatedAt:data.generatedAt||null,
      total:data.total||0,
      counts:data.counts||{},
      opportunities:Array.isArray(data.opportunities)
        ? data.opportunities
        : [],
      safety:{
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true
      }
    });

  }catch(err){
    console.error("[FUNDING_VERIFICATION_FATAL]",err);

    return res.status(500).json({
      ok:false,
      error:"FUNDING_VERIFICATION_FAILED",
      message:String(err.message||err)
    });
  }
});

app.use(cors());
const niaCommercialRouter = require("./commercial");
app.use("/api/commercial", niaCommercialRouter);
const niaRssRouter = require("./aios/rss/rss-api");
app.use("/api/rss", niaRssRouter);
// NIA_EXECUTIVE_OWNER_GUARD_V1
app.use("/api/executive", require("./owner-auth-middleware").requireOwnerAuth);

app.get("/api/executive/dashboard", async (req,res)=>{
  try{
    const bridge=require("./aios/rss/rss-revenue-bridge");
    const items=await bridge.discover(100);
    const eligible=new Set(["funding_opportunity","contract_opportunity","business_opportunity"]);
    const counts={};
    for(const x of items) counts[x.category]=(counts[x.category]||0)+1;
    const pipeline=items.filter(x=>eligible.has(x.category));

    res.json({
      ok:true,
      product:"Nia Executive OS",
      intelligence:{
        total:items.length,
        categories:counts
      },
      revenue_pipeline:{
        eligible:pipeline.length
      },
      governance:{
        mode:"READ_ONLY",
        external_execution:false,
        autonomous_execution:false,
        human_approval_required:true
      },
      generated_at:new Date().toISOString()
    });
  }catch(err){
    res.status(500).json({ok:false,error:err.message});
  }
});

app.use("/commercial", express.static(path.join(__dirname, "commercial/public")));
app.use(express.json({ limit: "256kb", inflate: false }));
// NIA_RESEND_OWNER_GUARD_V1
app.use("/api/aios/communications/resend", requireOwnerAuth);
app.use("/api/aios/communications/resend", require("./aios/routes/resend-api"));
// NIA_GMAIL_OWNER_GUARD_V1
app.use("/api/aios/communications/gmail", requireOwnerAuth);
app.use("/api/aios/communications/gmail", require("./aios/routes/gmail-api"));

// NIA_AI_TOOLS_OWNER_GUARD_V1
app.use("/api/aios/tools", requireOwnerAuth);
app.use("/api/aios/tools", require("./aios/routes/tool-api"));
app.get("/api/aios/providers/status",(req,res)=>res.json({ok:true,providers:["public-market"],mode:"READ_ONLY",execution_allowed:false,execution_authorized:false,execution_performed:false,autonomous_execution:false,human_approval_required:true}));
app.get("/api/aios/tools/status",(req,res)=>res.json({ok:true,service:"aios-tools",mode:"READ_ONLY",execution_allowed:false,execution_authorized:false,execution_performed:false,autonomous_execution:false,human_approval_required:true}));
console.log("✅ /api/aios/tools loaded");
app.get("/executive-v2.html", (req, res) => res.sendFile(path.join(__dirname, "dashboard/public/executive-v2.html")));
app.use(express.static(path.join(__dirname, "public"), { index: false }));
app.get("/", (_req, res) => res.redirect("/dashboard/index.html"));
app.use("/api/owner/chat", require("./nia-chat-api"));

require('./aios/tools/register-core-tools');
console.log('🧠 NIA AIOS CORE TOOLS LOADED');
console.log("🏰 Nia Capital OS Booting...");
// NIA_APPROVALS_OWNER_GUARD_V1 — health remains public.
app.use("/api/aios/approvals", (req, res, next) => {
  if (req.path === "/health") return next();
  return requireOwnerAuth(req, res, next);
});
app.use("/api/aios/approvals", require("./aios/approvals/approval-api"));
console.log("🛡️ /api/aios/approvals loaded");
// Legacy decision-gate route removed: module is not present in the recovery tree.
// Decision governance remains provided by decision-engine + action-gate + execution-governor + approval-api.
// NIA_FUNDING_OWNER_GUARD_V1
app.use("/api/funding", requireOwnerAuth);
// NIA_CAPITAL_RADAR_OWNER_GUARD_V1
app.use("/api/funding/radar", requireOwnerAuth);
app.use("/api/funding", require("./funding-engine/capital-radar-api"));
// NIA_ACQUISITION_OWNER_GUARD_V1
app.use("/api/acquisition", requireOwnerAuth);
app.use("/api/acquisition", require("./acquisition/acquisition-api"));
console.log("✅ /api/funding capital radar loaded");

// ============================================================
// ROUTE LOADER - SAFE LOADING WITH ERROR HANDLING
// ============================================================

function loadRoute(filePath, endpoint) {
  try {
    const router = require(filePath);
    app.use(endpoint, router);
    console.log(`✅ ${endpoint} loaded`);
  } catch (error) {
    console.warn(`⚠️  ${endpoint} skipped: ${error.message}`);
  }
}

// ============================================================
// CORE SYSTEM ROUTES
// ============================================================

// Grants & Funding
// NIA_GRANTS_OWNER_GUARD_V1
app.use("/api/grants", requireOwnerAuth);
loadRoute("./grants-engine/grant-api", "/api/grants");
loadRoute("./funding/funding-api", "/api/funding");

// Owner & CEO
loadRoute("./owner-draft-api", "/api/owner");
// NIA_CEO_OWNER_GUARD_V1
app.use("/api/ceo", requireOwnerAuth);
loadRoute("./ceo/grant-dashboard-api", "/api/ceo/dashboard");
// NIA_CEO_AUTOPILOT_OWNER_GUARD_V1
app.use("/api/ceo/autopilot", requireOwnerAuth);
loadRoute("./ceo/grant-autopilot-api", "/api/ceo/autopilot");
loadRoute("./ceo/decision-api", "/api/ceo/decision");
loadRoute("./ceo/ceo-api", "/api/ceo");

// Real Estate & Sales
// NIA_REALESTATE_OWNER_GUARD_V1
app.use("/api/realestate", requireOwnerAuth);
loadRoute("./hunter/realestate/realestate-api", "/api/realestate");
// NIA_SALES_OWNER_GUARD_V1
app.use("/api/sales", requireOwnerAuth);
loadRoute("./sales/sales-api", "/api/sales");
// NIA_SALES_DASHBOARD_OWNER_GUARD_V1
app.use("/api/sales-dashboard", requireOwnerAuth);
loadRoute("./sales/sales-dashboard-api", "/api/sales-dashboard");
// nia-sales endpoints consolidated into ./sales/sales-api

// Acquisition & Conversion
loadRoute("./acquisition/acquisition-api", "/api/acquisition");
loadRoute("./acquisition/acquisition-leads-api", "/api/acquisition/leads");
// NIA_CONVERSION_OWNER_GUARD_V1
app.use("/api/conversion", requireOwnerAuth);
loadRoute("./conversion/deal-closer-api", "/api/conversion");

// Autonomous & Autopilot
loadRoute("./autonomous/sales-loop-api", "/api/autonomous-sales");
loadRoute("./autonomous/autonomous-api", "/api/autonomous");
loadRoute("./autopilot/autopilot-api", "/api/autopilot");

// Intelligence & Analytics
// NIA_REVENUE_BRAIN_OWNER_GUARD_V1
app.use("/api/revenue-brain", requireOwnerAuth);
loadRoute("./intelligence/revenue-brain-api", "/api/revenue-brain");
// NIA_INTELLIGENCE_OWNER_GUARD_V1
app.use("/api/intelligence", requireOwnerAuth);
loadRoute("./intelligence/hunter-api", "/api/intelligence");
loadRoute("./intelligence/intelligence-api", "/api/intelligence");

// Reports & Insights
// NIA_BRIEFING_OWNER_GUARD_V1
app.use("/api/briefing", requireOwnerAuth);
loadRoute("./reports/revenue-briefing-api", "/api/briefing");
// NIA_REVENUE_OWNER_GUARD_V1
app.use("/api/revenue", requireOwnerAuth);
loadRoute("./revenue/intelligence-api", "/api/revenue/intelligence");

// Command Center & Executive
loadRoute("./command-center/executive-api", "/api/executive");
// NIA_COMMAND_OWNER_GUARD_V1
app.use("/api/command", (req, res, next) => {
  if (req.path === "/health") return next();
  return requireOwnerAuth(req, res, next);
});
loadRoute("./command-center/executive-dashboard-api", "/api/command");
loadRoute("./command-center/revenue-dashboard-api", "/api/command");

// Chief of Staff
app.use("/api/chief", requireOwnerAuth);
loadRoute("./chief-of-staff/chief-api", "/api/chief");

// Outreach & Engagement
// NIA_OUTREACH_OWNER_GUARD_V1
app.use("/api/outreach", requireOwnerAuth);
loadRoute("./outreach/outreach-api", "/api/outreach");
loadRoute("./outreach/outreach-execution-api", "/api/outreach/execution");

// Cashflow & Finances
// NIA_CASHFLOW_OWNER_GUARD_V1
app.use("/api/cashflow", requireOwnerAuth);
loadRoute("./cashflow/cashflow-api", "/api/cashflow");

// Revenue & Operations
loadRoute("./revenue/revenue-api", "/api/revenue");
// NIA_PROSPECTS_OWNER_GUARD_V1
app.use("/api/prospects", requireOwnerAuth);
loadRoute("./revenue/prospects/prospect-api", "/api/prospects");
loadRoute("./revenue/automation/automation-api", "/api/revenue/automation");
loadRoute("./revenue/conversion/conversion-api", "/api/conversion");
// NIA_PROPOSALS_OWNER_GUARD_V1
app.use("/api/proposals", requireOwnerAuth);
loadRoute("./revenue/proposals/proposal-api", "/api/proposals");
// NIA_OPERATOR_OWNER_GUARD_V1
app.use("/api/operator", requireOwnerAuth);
loadRoute("./revenue/operator/operator-api", "/api/operator");
// NIA_FOLLOWUP_OWNER_GUARD_V1
app.use("/api/followup", requireOwnerAuth);
loadRoute("./revenue/followup/followup-api", "/api/followup");

// Opportunities & Router
// NIA_OPPORTUNITIES_OWNER_GUARD_V1
app.use("/api/opportunities", requireOwnerAuth);
loadRoute("./opportunities/opportunity-api", "/api/opportunities");
// NIA_ROUTER_OWNER_GUARD_V1
app.use("/api/router", requireOwnerAuth);
loadRoute("./router/opportunity-router-api", "/api/router");

// Memory & Dashboard
app.use("/api/memory", requireOwnerAuth);
loadRoute("./memory/memory-api", "/api/memory");
// NIA_DASHBOARD_OWNER_GUARD_V1
app.use("/api/dashboard", requireOwnerAuth);
loadRoute("./dashboard/dashboard-api", "/api/dashboard");
loadRoute("./proposals/proposal-api", "/api/proposals");

// ============================================================
// HEALTH CHECK ENDPOINTS
// ============================================================

app.get("/api/health", (req, res) => {
  res.json({
    system: "Nia Capital OS",
    status: "ONLINE",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    node: process.version
  });
});

app.get("/api/watson/health", (req, res) => {
  res.json({
    status: "Watson Online",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: "1.0.0",
    environment: process.env.NODE_ENV || "production"
  });
});

app.get("/api/system/health", (req, res) => {
  res.json({
    status: "online",
    system: "Nia Capital OS",
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// ============================================================
// STATUS ENDPOINTS
// ============================================================

app.get("/api/status", (req, res) => {
  res.json({
    system: "Nia Capital OS",
    status: "OPERATIONAL",
    timestamp: new Date().toISOString(),
    version: "1.0",
    environment: process.env.NODE_ENV || "production"
  });
});

app.get("/api/owner/funding/review/decisions", (req, res) => {
  try {
    const engine = require("./funding-engine/funding-review-decision-engine");
    const result = engine.buildDecisionQueue();

    return res.status(200).json({
      ok: true,
      ...result
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_DECISION_QUEUE_FAILED",
      message: err.message
    });
  }
});

app.get("/api/owner/funding/review/queue", (req, res) => {
  try {
    const prioritizer = require("./funding-engine/funding-review-prioritizer");
    const result = prioritizer.buildReviewQueue();

    return res.status(200).json({
      ok: true,
      ...result
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_REVIEW_QUEUE_FAILED",
      message: err.message
    });
  }
});

app.get("/api/owner/funding/review", (req, res) => {
  try {
    const ledger = require("./funding-engine/funding-review-ledger");
    const data = ledger.loadLedger();

    const entries = Array.isArray(data.entries) ? data.entries : [];

    return res.status(200).json({
      ok: true,
      organization: data.organization,
      entryCount: entries.length,
      entries,
      safety: {
        submissionAllowed: false,
        signingAllowed: false,
        financialExecutionAllowed: false,
        moneyMovementAllowed: false,
        automaticApprovalAllowed: false,
        ownerApprovalRequired: true,
        ownerSignatureRequired: true
      }
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_REVIEW_LOAD_FAILED",
      message: err.message
    });
  }
});

app.post("/api/owner/funding/opportunities/sync", (req, res) => {
  try {
    const sync = require("./funding-engine/funding-registry-sync");
    const result = sync.syncReviewQueue();

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_REGISTRY_SYNC_FAILED",
      message: err.message
    });
  }
});



app.post("/api/owner/funding/lifecycle/transition", (req, res) => {
  try {
    const stateMachine = require("./funding-engine/funding-decision-state-machine");
    const lifecycleStore = require("./funding-engine/funding-lifecycle-store");
    const ledger = require("./funding-engine/funding-transition-ledger");

    const {
      opportunityId,
      targetState,
      reason
    } = req.body || {};

    if (!opportunityId || !targetState) {
      return res.status(400).json({
        ok: false,
        error: "TRANSITION_INPUT_REQUIRED"
      });
    }

    const data = lifecycleStore.loadStore();

    const record = data.records.find(
      x => x.id === String(opportunityId)
    );

    if (!record) {
      return res.status(404).json({
        ok: false,
        error: "OPPORTUNITY_NOT_FOUND"
      });
    }

    const previousState = record.state;

    if (!stateMachine.canTransition(previousState, targetState)) {
      return res.status(409).json({
        ok: false,
        error: "INVALID_STATE_TRANSITION",
        opportunityId: record.id,
        previousState,
        targetState
      });
    }

    /*
     * Explicit safety boundary:
     * this endpoint never authorizes submission, signing,
     * financial execution, money movement, or automatic approval.
     */
    const nextRecord = {
      ...record,
      state: targetState,
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    };

    lifecycleStore.upsertRecord(nextRecord);

    const event = ledger.appendEvent({
      id: `transition-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      opportunityId: record.id,
      previousState,
      newState: targetState,
      actor: "OWNER",
      reason: reason || "OWNER_AUTHENTICATED_TRANSITION",
      timestamp: new Date().toISOString()
    });

    return res.status(200).json({
      ok: true,
      organization: "House of Jazzu",
      transition: event,
      state: nextRecord,
      safety: {
        submissionAllowed: false,
        signingAllowed: false,
        financialExecutionAllowed: false,
        moneyMovementAllowed: false,
        automaticApprovalAllowed: false,
        ownerApprovalRequired: true,
        ownerSignatureRequired: true
      }
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_TRANSITION_FAILED",
      message: err.message
    });
  }
});

app.get("/api/owner/funding/lifecycle", (req, res) => {
  try {
    const stateMachine = require("./funding-engine/funding-decision-state-machine");
    const registry = require("./funding-engine/funding-opportunity-registry");

    const data = registry.loadRegistry();

    if (data.organization !== "House of Jazzu") {
      return res.status(500).json({
        ok: false,
        error: "REGISTRY_ORGANIZATION_MISMATCH"
      });
    }

    const opportunities = Array.isArray(data.opportunities)
      ? data.opportunities
      : [];

    const lifecycle = opportunities.map((item) => {
      const id = item.id || item.opportunityId || item.name;

      if (!id) {
        throw new Error("OPPORTUNITY_ID_MISSING");
      }

      const record = stateMachine.initialRecord(String(id));

      return {
        id: record.id,
        state: record.state,
        ownerApprovalRequired: record.ownerApprovalRequired,
        ownerSignatureRequired: record.ownerSignatureRequired,
        submissionAllowed: record.submissionAllowed,
        signingAllowed: record.signingAllowed,
        financialExecutionAllowed: record.financialExecutionAllowed,
        moneyMovementAllowed: record.moneyMovementAllowed,
        automaticApprovalAllowed: record.automaticApprovalAllowed
      };
    });

    return res.status(200).json({
      ok: true,
      organization: data.organization,
      lifecycleCount: lifecycle.length,
      lifecycle,
      transitions: stateMachine.TRANSITIONS,
      safety: stateMachine.SAFETY
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_LIFECYCLE_LOAD_FAILED",
      message: err.message
    });
  }
});

app.get("/api/owner/funding/opportunities", (req,res) => {
  const fs=require("fs");

  try {
    const file="data/funding/normalized-opportunities.json";

    if(!fs.existsSync(file)){
      return res.json({
        ok:true,
        organization:"House of Jazzu",
        mode:"OWNER_REVIEW_ONLY",
        opportunityCount:0,
        opportunities:[],
        safety:{
          submissionAllowed:false,
          signingAllowed:false,
          financialExecutionAllowed:false,
          moneyMovementAllowed:false,
          automaticApprovalAllowed:false,
          ownerApprovalRequired:true,
          ownerSignatureRequired:true
        }
      });
    }

    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    const opportunities=Array.isArray(data.opportunities)
      ? data.opportunities
      : [];

    return res.json({
      ok:true,
      organization:"House of Jazzu",
      mode:"OWNER_REVIEW_ONLY",
      indexVersion:data.version||"1.0",
      opportunityCount:opportunities.length,
      opportunities,
      safety:{
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true
      }
    });
  }catch(err){
    console.error("[FUNDING_OPPORTUNITIES_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"FUNDING_OPPORTUNITIES_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/decisions", (req, res) => {
  try {
    const ledger = require("./funding-engine/funding-decision-ledger");
    const result = ledger.loadLedger();

    if (result.organization !== "House of Jazzu") {
      return res.status(500).json({
        ok: false,
        error: "LEDGER_ORGANIZATION_MISMATCH"
      });
    }

    return res.status(200).json({
      ok: true,
      organization: result.organization,
      entryCount: result.entries.length,
      entries: result.entries,
      safety: {
        submissionAllowed: false,
        signingAllowed: false,
        financialExecutionAllowed: false,
        moneyMovementAllowed: false,
        automaticApprovalAllowed: false,
        ownerApprovalRequired: true,
        ownerSignatureRequired: true
      }
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_DECISION_LEDGER_FAILED",
      message: err.message
    });
  }
});

app.post("/api/owner/funding/pipeline", async (req, res) => {
  try {
    const pipeline = require("./funding-engine/funding-pipeline");
    const body = req.body || {};
    const candidates = Array.isArray(body.candidates) ? body.candidates : [];

    const result = await pipeline.run(candidates);

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_PIPELINE_FAILED",
      message: err.message
    });
  }
});


app.post("/api/owner/funding/collect", (req,res) => {
  const fs=require("fs");
  try {
    const dir="data/funding";
    fs.mkdirSync(dir,{recursive:true});

    const candidates=[
      "data/funding/verified-funding-intake.json",
      "data/funding/funding-discovery-run.json"
    ];

    const sources=[];
    const opportunities=[];

    for(const file of candidates){
      if(!fs.existsSync(file)) continue;
      try{
        const data=JSON.parse(fs.readFileSync(file,"utf8"));
        sources.push(file);

        const rows=Array.isArray(data)
          ? data
          : Array.isArray(data.opportunities)
            ? data.opportunities
            : Array.isArray(data.results)
              ? data.results
              : [];

        for(const row of rows){
          if(row && typeof row==="object"){
            opportunities.push({
              ...row,
              sourceFile:file,
              collectedAt:new Date().toISOString()
            });
          }
        }
      }catch(err){
        console.warn("[FUNDING_COLLECT_SKIP]",file,err.message);
      }
    }

    const output={
      ok:true,
      organization:"House of Jazzu",
      mode:"OWNER_REVIEW_ONLY",
      collectedAt:new Date().toISOString(),
      sourceCount:sources.length,
      opportunityCount:opportunities.length,
      opportunities,
      safety:{
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true
      }
    };

    fs.writeFileSync(
      "data/funding/collected-opportunities.json",
      JSON.stringify(output,null,2)
    );

    return res.json(output);
  }catch(err){
    console.error("[FUNDING_COLLECT_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"FUNDING_COLLECT_FAILED",
      message:String(err.message||err)
    });
  }
});

app.post("/api/owner/funding/analyze", (req,res) => {
  const fs=require("fs");
  try {
    const candidates=[
      "data/funding/verified-funding-intake.json",
      "data/funding/funding-discovery-run.json"
    ];

    const opportunities=[];

    for(const file of candidates){
      if(!fs.existsSync(file)) continue;

      try{
        const data=JSON.parse(fs.readFileSync(file,"utf8"));
        const rows=Array.isArray(data)
          ? data
          : Array.isArray(data.opportunities)
            ? data.opportunities
            : Array.isArray(data.results)
              ? data.results
              : [];

        for(const row of rows){
          if(row && typeof row==="object"){
            opportunities.push({
              ...row,
              sourceFile:file,
              analysis:{
                status:"OWNER_REVIEW",
                fitStatus:"REVIEW_REQUIRED",
                evidenceStatus:Array.isArray(row.missingEvidence)&&row.missingEvidence.length
                  ? "INCOMPLETE"
                  : "AVAILABLE",
                recommendedAction:"OWNER_REVIEW"
              },
              analyzedAt:new Date().toISOString()
            });
          }
        }
      }catch(err){
        console.warn("[FUNDING_ANALYZE_SKIP]",file,err.message);
      }
    }

    const output={
      ok:true,
      organization:"House of Jazzu",
      mode:"OWNER_REVIEW_ONLY",
      analyzedAt:new Date().toISOString(),
      sourceCount:candidates.filter(f=>fs.existsSync(f)).length,
      opportunityCount:opportunities.length,
      opportunities,
      safety:{
        submissionAllowed:false,
        signingAllowed:false,
        financialExecutionAllowed:false,
        moneyMovementAllowed:false,
        automaticApprovalAllowed:false,
        ownerApprovalRequired:true,
        ownerSignatureRequired:true
      }
    };

    fs.mkdirSync("data/funding",{recursive:true});
    fs.writeFileSync(
      "data/funding/analyzed-opportunities.json",
      JSON.stringify(output,null,2)
    );

    return res.json(output);
  }catch(err){
    console.error("[FUNDING_ANALYZE_FATAL]",err);
    return res.status(500).json({
      ok:false,
      error:"FUNDING_ANALYZE_FAILED",
      message:String(err.message||err)
    });
  }
});

app.get("/api/owner/funding/discovery", async (req, res) => {
  try {
    const engine = require("./funding-engine/funding-discovery-engine");
    const result = await engine.discover();

    return res.status(200).json({
      ok: true,
      ...result
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_DISCOVERY_FAILED",
      message: err.message
    });
  }
});

app.post("/api/owner/funding/intake", (req, res) => {
  try {
    const intake = require("./funding-engine/verified-funding-intake");
    const body = req.body || {};
    const candidates = Array.isArray(body.candidates) ? body.candidates : [];

    if (!candidates.length) {
      return res.status(400).json({
        ok: false,
        error: "FUNDING_CANDIDATES_REQUIRED"
      });
    }

    const result = intake.intake(candidates);

    return res.status(200).json({
      ok: true,
      ...result
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "FUNDING_INTAKE_FAILED",
      message: err.message
    });
  }
});

app.post("/api/owner/funding/analyze", (req,res) => {
  try {
    const file="data/funding/collected-opportunities.json";
    if(!fs.existsSync(file)) {
      return res.status(409).json({
        ok:false,
        error:"NO_COLLECTED_OPPORTUNITIES",
        message:"Run collection before analysis."
      });
    }

    const input=JSON.parse(fs.readFileSync(file,"utf8"));
    const opportunities=(input.opportunities||[]).map(o => ({
      ...o,
      verificationStatus:
        o.officialUrl && o.source === "Grants.gov" ? "SOURCE_VERIFIED" : "REJECTED",
      reviewPriority:
        o.officialUrl && o.closeDate ? "OWNER_REVIEW" : "REVIEW_REQUIRED",
      ownerReviewOnly:true,
      submissionAllowed:false,
      signingAllowed:false,
      financialExecutionAllowed:false,
      moneyMovementAllowed:false,
      automaticApprovalAllowed:false,
      ownerApprovalRequired:true,
      ownerSignatureRequired:true,
      analyzedAt:new Date().toISOString()
    }));

    fs.mkdirSync("data/funding",{recursive:true});
    fs.writeFileSync(
      "data/funding/analyzed-opportunities.json",
      JSON.stringify({
        ok:true,
        analyzedAt:new Date().toISOString(),
        count:opportunities.length,
        opportunities
      },null,2)
    );

    res.json({
      ok:true,
      analyzed:opportunities.length,
      stored:"data/funding/analyzed-opportunities.json",
      mode:"OWNER_REVIEW_ONLY"
    });
  } catch(err) {
    console.error("[FUNDING_ANALYZE_FATAL]",err);
    res.status(500).json({
      ok:false,
      error:"FUNDING_ANALYSIS_FAILED",
      message:String(err.message || err)
    });
  }
});

app.get("/api/owner/grant-registry", (req, res) => {
  try {
    const fs = require("fs");
    const path = require("path");
    const file = path.join(__dirname, "data/canonical-grant-registry.json");
    if (!fs.existsSync(file)) {
      return res.status(404).json({
        ok: false,
        error: "CANONICAL_GRANT_REGISTRY_MISSING"
      });
    }
    const registry = JSON.parse(fs.readFileSync(file, "utf8"));
    return res.status(200).json({
      ok: true,
      mode: "OWNER_REVIEW_ONLY",
      registryVersion: registry.registryVersion,
      canonicalOpportunityCount: registry.canonicalOpportunityCount,
      verifiedDraftCount: registry.verifiedDraftCount,
      quarantinedDraftCount: registry.quarantinedDraftCount,
      safety: {
        submissionAllowed: false,
        signingAllowed: false,
        financialExecutionAllowed: false,
        moneyMovementAllowed: false,
        automaticApprovalAllowed: false,
        ownerApprovalRequired: true,
        ownerSignatureRequired: true
      },
      verified: registry.verified || [],
      quarantined: registry.quarantined || []
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "CANONICAL_GRANT_REGISTRY_READ_FAILED",
      message: err.message
    });
  }
});

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "healthy",
    system: "Nia Capital OS",
    deployment: "NIA-CAPITAL-OS",
    entrypoint: "server-watson.js",
    timestamp: new Date().toISOString()
  });
});


// ============================================================
app.use("/api/owner/envelope", require("./aios/routes/envelope-api"));

// NIA_CAPITAL_PLAN_OWNER_GUARD_V1
app.use("/api/capital/plan", requireOwnerAuth);
app.use("/api/capital/plan", require("./aios/routes/plan-api"));

app.use("/api/owner/outcome", require("./aios/routes/outcome-api"));

app.use("/api/owner/brief", require("./aios/routes/brief-api"));

app.use("/api/owner/auto-draft", requireOwnerAuth);
app.use("/api/owner/auto-draft", require("./aios/routes/auto-draft-api"));

app.use("/api/owner/application", requireOwnerAuth);
app.use("/api/owner/application", require("./aios/routes/application-api"));

app.use("/api/owner/voice", requireOwnerAuth);
app.use("/api/owner/voice", require("./aios/routes/voice-api"));

app.use("/api/owner/executive", requireOwnerAuth);
app.use("/api/owner/executive", require("./aios/routes/executive-api"));

app.use("/api/owner/realestate", requireOwnerAuth);
app.use("/api/owner/realestate", require("./aios/routes/realestate-api"));

app.use("/api/owner/contacts", requireOwnerAuth);
// ============================================================

// Capital engine mount
app.use("/api/capital", require("./aios/routes/capital-api"));
// Autonomy gate — T1/T2 unlocked, T4 permanently blocked
// NIA_AUTONOMY_OWNER_GUARD_V1
app.use("/api/autonomy", requireOwnerAuth);
app.use("/api/autonomy", require("./aios/routes/autonomy-api"));
// NIA_QUANTUM_DASHBOARD_OWNER_GUARD_V1
app.use("/api/quantum/dashboard", requireOwnerAuth);
app.use("/api/quantum/dashboard", require("./aios/routes/quantum-dashboard-api"));
app.use("/api/nia", requireOwnerAuth);
app.use("/api/nia", require("./aios/routes/nia-chat"));
app.use("/api/nia/design", requireOwnerAuth);
app.use("/api/owner/slack", requireOwnerAuth);
app.use("/api/owner/slack", require("./aios/routes/slack-api"));
app.use("/api/nia/design", require("./aios/routes/nia-design"));
require('./aios/routes/official-capital-opportunities-api')(app);

require("./aios/routes/nsf-sbir-application-api")(app);

// NIA_API_V1_ROUTER_V1
const { createApiV1Handler } = require("./aios/routes/api-v1-router");
const apiV1Handler = createApiV1Handler({
  config: typeof config !== "undefined" ? config : { readOnly: true },
  passwordAuth: typeof passwordAuth !== "undefined" ? passwordAuth : null,
  edgeGuards: typeof edgeGuards !== "undefined" ? edgeGuards : null,
  executionGovernor: typeof executionGovernor !== "undefined" ? executionGovernor : null,
  memoryStore: typeof memoryStore !== "undefined" ? memoryStore : null,
  jobQueue: typeof jobQueue !== "undefined" ? jobQueue : null,
  grantWorkflowStore: typeof grantWorkflowStore !== "undefined" ? grantWorkflowStore : null,
  revenuePipelineStore: typeof revenuePipelineStore !== "undefined" ? revenuePipelineStore : null,
  agentOrchestrator: typeof agentOrchestrator !== "undefined" ? agentOrchestrator : null
});
app.all(/^\/api\/v1\/.*/, (req, res, next) => {
  Promise.resolve(apiV1Handler(req, res)).catch(next);
});

app.use((req, res) => {
  res.status(404).json({
    error: "Route not found",
    path: req.path,
    method: req.method
  });
});

// ============================================================
// ERROR HANDLER
// ============================================================

app.use((err, req, res, next) => {
  const status = Number(err.status || err.statusCode) || 500;
  const clientError = status >= 400 && status < 500;
  console.error("Error:", status, err.message);
  if (res.headersSent) return next(err);
  res.status(clientError ? status : 500).json({
    error: clientError ? (err.type || "Bad Request") : "Internal Server Error",
    message: clientError ? err.message : "Internal Server Error",
    timestamp: new Date().toISOString()
  });
});

// ============================================================
// START SERVER
// ============================================================

const httpServer = app.listen(PORT, HOST, () => {
  console.log(`\n🚀 Nia Capital OS ONLINE`);

if (process.env.NIA_ENABLE_EXECUTIVE_SCHEDULER === "true") {
  try {
    require("./aios/design/scheduler").start();
  } catch (e) {
    console.warn("[scheduler] failed:", e.message);
  }
} else {
  console.log("[NIA scheduler] held — explicit enablement required");
}
  console.log(`📍 Listening on port ${PORT}`);
  console.log(`🌍 http://${HOST}:${PORT}`);
  console.log(`⏰ Started at ${new Date().toISOString()}\n`);
});


// NIA_GRACEFUL_SHUTDOWN_V1
let shutdownStarted = false;

function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;

  console.log("[shutdown] " + signal + " received; stopping scheduler and draining HTTP requests");

  let schedulerError = null;
  try {
    require("./aios/design/scheduler").stop();
  } catch (error) {
    schedulerError = error;
    console.error("[shutdown] scheduler stop failed:", error.message);
  }

  httpServer.close((serverError) => {
    (async () => {
      try {
        const niaChatRoute = require("./aios/routes/nia-chat");

        if (typeof niaChatRoute.closeMemory === "function") {
          await niaChatRoute.closeMemory();
        }

        if (schedulerError) throw schedulerError;
        if (serverError) throw serverError;

        console.log("[shutdown] scheduler, HTTP server, and encrypted memory closed");
      } catch (error) {
        console.error("[shutdown] cleanup failed:", error.message);
        process.exitCode = 1;
      }
    })();
  });
}

process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason && reason.stack ? reason.stack : reason);
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err && err.stack ? err.stack : err);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 15000).unref();
  shutdown("uncaughtException");
});
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

module.exports = app;

