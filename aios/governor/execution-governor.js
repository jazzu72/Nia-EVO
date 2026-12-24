'use strict';

const EXECUTION_MODE='CONTROLLED_EXECUTION';

const LEVELS={
  low:1,
  medium:2,
  high:3,
  critical:4
};

const EXECUTION_ALLOWED =
  String(process.env.EXECUTION_ALLOWED || 'false').toLowerCase() === 'true';

const EXECUTION_AUTHORIZED =
  String(process.env.EXECUTION_AUTHORIZED || 'false').toLowerCase() === 'true';

const READ_ONLY_AUTONOMOUS_TOOLS=Object.freeze(new Set(['acquisition_stats','top_prospects','revenue_dashboard','automation_queue','outreach_queue','system_status','list_modules','intelligence_snapshot',
'rss_revenue_discovery']));

const GOVERNANCE=Object.freeze({
  execution_allowed:EXECUTION_ALLOWED,
  execution_authorized:EXECUTION_AUTHORIZED,
  execution_performed:false,
  autonomous_execution:false,
  human_approval_required:true
});

async function authorize(tool,context={}){
  const risk=LEVELS[tool.risk]||2;
  const autonomousRequested =
    context.autonomous===true || context.autonomous_execution===true;
  const readOnlyAutonomy =
    autonomousRequested &&
    READ_ONLY_AUTONOMOUS_TOOLS.has(String(tool.name || tool));

  if(readOnlyAutonomy && risk===LEVELS.low){
    return {
      execute:true,
      mode:'BOUNDED_READ_ONLY_AUTONOMY',
      governance:{
        ...GOVERNANCE,
        autonomous_execution:true,
        external_side_effects_allowed:false,
        human_approval_required:true
      }
    };
  }

  if(!EXECUTION_ALLOWED || !EXECUTION_AUTHORIZED){
    return {
      execute:false,
      reason:'Controlled execution is not authorized',
      governance:GOVERNANCE
    };
  }

  if(context.autonomous===true || context.autonomous_execution===true){
    return {
      execute:false,
      reason:'Autonomous execution is disabled',
      governance:GOVERNANCE
    };
  }

  if(risk>=LEVELS.medium && context.approved!==true){
    return {
      execute:false,
      reason:'Human approval required for state-changing or high-risk action',
      governance:GOVERNANCE
    };
  }

  return {
    execute:true,
    mode:EXECUTION_MODE,
    governance:GOVERNANCE
  };
}

function authorizeResend({ approval, ownerAuthenticated, payload_sha256, claim_id } = {}) {
  const validDigest =
    typeof payload_sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(payload_sha256);

  const validClaim =
    typeof claim_id === 'string' &&
     /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claim_id);

  const validApproval =
    approval &&
    approval.action_type === 'resend_email' &&
    approval.provider === 'resend' &&
    approval.status === 'CLAIMED' &&
    approval.execution_allowed === true &&
    approval.execution_authorized === true &&
    approval.execution_claimed === true &&
    approval.execution_performed === false &&
    approval.autonomous_execution === false &&
    approval.payload_sha256 === payload_sha256 &&
    approval.claim_id === claim_id;

  if (
    ownerAuthenticated !== true ||
    !validDigest ||
    !validClaim ||
    !validApproval
  ) {
    return {
      execute: false,
      reason: 'Resend-specific owner authorization requirements not satisfied',
      governance: GOVERNANCE
    };
  }

  return {
    execute: true,
    mode: 'OWNER_BOUND_SINGLE_USE_RESEND',
    governance: {
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      external_side_effects_allowed: true,
      scope: 'ONE_RESEND_PAYLOAD_BOUND_TO_ONE_LEDGER_CLAIM'
    }
  };
}


function authorizeGmail({ approval, ownerAuthenticated, payload_sha256, claim_id } = {}) {
  const validDigest =
    typeof payload_sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(payload_sha256);

  const validClaim =
    typeof claim_id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claim_id);

  const validApproval =
    approval &&
    approval.action_type === 'gmail_email' &&
    approval.provider === 'gmail' &&
    approval.status === 'CLAIMED' &&
    approval.execution_allowed === true &&
    approval.execution_authorized === true &&
    approval.execution_claimed === true &&
    approval.execution_performed === false &&
    approval.autonomous_execution === false &&
    approval.payload_sha256 === payload_sha256 &&
    approval.claim_id === claim_id;

  if (
    ownerAuthenticated !== true ||
    !validDigest ||
    !validClaim ||
    !validApproval
  ) {
    return {
      execute: false,
      reason: 'Gmail-specific owner authorization requirements not satisfied',
      governance: GOVERNANCE
    };
  }

  return {
    execute: true,
    mode: 'OWNER_BOUND_SINGLE_USE_GMAIL',
    governance: {
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      external_side_effects_allowed: true,
      scope: 'ONE_GMAIL_PAYLOAD_BOUND_TO_ONE_LEDGER_CLAIM'
    }
  };
}

module.exports={
  EXECUTION_MODE,
  GOVERNANCE,
  authorize,
  authorizeResend,
  authorizeGmail
};
