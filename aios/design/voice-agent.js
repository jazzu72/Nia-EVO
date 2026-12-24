const ELEVEN_BASE = "https://api.elevenlabs.io/v1";
function key() { return process.env.ELEVENLABS_API_KEY || ""; }
function agentId() { return process.env.ELEVENLABS_AGENT_ID || "agent_5801k3vc89hqenaszpyprrc7k53q"; }
async function getAgentConfig() {
  const r = await fetch(ELEVEN_BASE + "/convai/agents/" + agentId(), { headers: { "xi-api-key": key() }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("agent_config " + r.status);
  return r.json();
}
async function getSignedUrl() {
  const r = await fetch(ELEVEN_BASE + "/convai/conversation/get-signed-url?agent_id=" + agentId(), { headers: { "xi-api-key": key() }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("signed_url " + r.status);
  return (await r.json()).signed_url;
}
async function buildNiaContext() {
  const ctx = { capital: null, autonomy: "unknown" };
  try {
    const engine = require("../capital/parallel-capital-engine");
    const sources = await engine.getLiveCapitalSources();
    const result = await engine.discover(sources);
    ctx.capital = { opportunities: result.summary.total_opportunities, total: result.summary.total_amount, by_lane: result.summary.by_lane };
  } catch (e) {}
  try { ctx.autonomy = require("../../tools/autonomy-gate").loadConfig().mode; } catch (e) {}
  return ctx;
}
module.exports = { getAgentConfig, getSignedUrl, buildNiaContext, agentId };
