'use strict';

const autonomyPolicy = require('../governor/autonomy-policy');

const fabric = require('../tools/tool-fabric');
const ledger = require('../approvals/approval-ledger');

async function run({ tool, args = {}, context = {}, approval_id } = {}) {
  if (!tool) throw new Error('Tool required');

  const approvalId = String(approval_id || '').trim();

  if (!approvalId) {
    return {
      status: 'authorization_required',
      tool,
      execution_mode: 'CONTROLLED_EXECUTION',
      execution_performed: false,
      execution_allowed: false,
      execution_authorized: false,
      autonomous_execution: false,
      external_side_effects_allowed: false,
      human_approval_required: true,
      reason: 'Durable approval_id required'
    };
  }

  const approval = ledger.getApprovalState(approvalId);

  if (approval?.action_type === 'resend_email' || approval?.action_type === 'gmail_email') {
    return {
      status: 'dedicated_workflow_required',
      tool,
      approval_id: approvalId,
      execution_mode: 'CONTROLLED_EXECUTION',
      execution_performed: false,
      execution_allowed: false,
      execution_authorized: false,
      autonomous_execution: false,
      external_side_effects_allowed: false,
      human_approval_required: true,
      reason: 'Email approvals cannot use the generic execution coordinator'
    };
  }


  if (!approval) {
    return {
      status: 'authorization_required',
      tool,
      approval_id: approvalId,
      execution_mode: 'CONTROLLED_EXECUTION',
      execution_performed: false,
      execution_allowed: false,
      execution_authorized: false,
      autonomous_execution: false,
      external_side_effects_allowed: false,
      human_approval_required: true,
      reason: 'Approval record not found'
    };
  }

  if (
    approval.status !== 'AUTHORIZED' ||
    approval.execution_authorized !== true ||
    approval.execution_allowed !== true ||
    approval.execution_performed === true ||
    approval.autonomous_execution === true
  ) {
    return {
      status: 'authorization_required',
      tool,
      approval_id: approvalId,
      approval_status: approval.status,
      execution_mode: 'CONTROLLED_EXECUTION',
      execution_performed: false,
      execution_allowed: false,
      execution_authorized: false,
      autonomous_execution: false,
      external_side_effects_allowed: false,
      human_approval_required: true,
      reason: 'Valid explicit execution authorization is required'
    };
  }

  const result = await fabric.execute(tool, args, {
    ...context,
    approval_id: approvalId,
    approved: true,
    human_approved: true,
    execution_mode: 'CONTROLLED_EXECUTION',
    autonomous: false,
    autonomous_execution: false
  });

  const executed = result?.status === 'executed';

  if (executed) {
    try {
      ledger.markExecutionPerformed(approvalId, tool, result);
    } catch (error) {
      return {
        status: 'execution_recording_failed',
        critical: true,
        tool,
        approval_id: approvalId,
        execution_mode: 'CONTROLLED_EXECUTION',
        execution_performed: true,
        ledger_recording_status:
          error?.ledger_committed === true
            ? 'EVENT_COMMITTED_CHECKPOINT_FAILED'
            : 'UNKNOWN',
        action_may_have_occurred: true,
        automatic_retry_permitted: false,
        manual_reconciliation_required: true,
        execution_allowed: true,
        execution_authorized: true,
        autonomous_execution: false,
        external_side_effects_allowed: false,
        human_approval_required: true,
        result,
        recording_error: {
          code: error?.code || 'APPROVAL_LEDGER_RECORDING_FAILED',
          message: error?.message || 'Execution event recording failed'
        }
      };
    }
  }

  return {
    status: result?.status || 'completed',
    tool,
    approval_id: approvalId,
    execution_mode: 'CONTROLLED_EXECUTION',
    execution_performed: executed,
    execution_allowed: true,
    execution_authorized: true,
    autonomous_execution: false,
    external_side_effects_allowed: false,
    human_approval_required: true,
    result
  };
}

module.exports = { evaluateAutonomy, run };


function evaluateAutonomy(domain) {
  const value = String(domain || '').trim();
  if (autonomyPolicy.POLICY.prohibited_autonomous_domains.includes(value)) {
    return {
      autonomous: false,
      status: 'BLOCKED',
      reason: 'Prohibited autonomous domain',
      domain: value,
      policy: autonomyPolicy.POLICY.mode
    };
  }
  if (autonomyPolicy.canOperateAutonomously(value)) {
    return {
      autonomous: true,
      status: 'AUTONOMOUS_ALLOWED',
      reason: 'Permitted bounded-autonomy domain',
      domain: value,
      policy: autonomyPolicy.POLICY.mode
    };
  }
  return {
    autonomous: false,
    status: 'APPROVAL_REQUIRED',
    reason: 'Domain requires explicit approval',
    domain: value,
    policy: autonomyPolicy.POLICY.mode
  };
}
