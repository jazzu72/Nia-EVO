"use strict";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatKpiValue(metric) {
  if (!metric || metric.epistemicStatus === "UNAVAILABLE" || metric.value === null || metric.value === undefined) {
    return "UNAVAILABLE";
  }
  if (typeof metric.value === "number") return metric.value.toLocaleString("en-US");
  if (Array.isArray(metric.value)) return `${metric.value.length}`;
  if (typeof metric.value === "object") {
    return `${metric.value.registeredAgents ?? 0} agents`;
  }
  return escapeHtml(metric.value);
}

function badgeClass(status) {
  if (status === "VERIFIED") return "badge-verified";
  if (status === "ESTIMATED") return "badge-estimated";
  return "badge-unavailable";
}

function renderCommandCenterHtml(state) {
  const navHtml = state.navigation
    .map(
      (item) =>
        `<a class="nav-item" href="#${escapeHtml(item.id)}" data-section="${escapeHtml(item.id)}">${escapeHtml(item.label)}</a>`
    )
    .join("\n");

  const ov = state.overview;
  const kpiCards = [
    ["Funding Opportunities", ov.fundingOpportunities],
    ["Verified Grants", ov.verifiedGrants],
    ["Awaiting Review", ov.applicationsAwaitingReview],
    ["Potential Funding (Not Cash)", ov.potentialFundingValue],
    ["Confirmed Awards", ov.confirmedAwardsTotal],
    ["Revenue Pipeline", ov.revenuePipelineValue],
    ["Expected Revenue", ov.expectedRevenue],
    ["Actual Received Revenue", ov.actualReceivedRevenue],
    ["Enterprise Opportunities", ov.enterpriseOpportunities],
    ["Active Strategic Projects", ov.activeStrategicProjects],
    ["Pending Decisions", ov.pendingDecisions],
    ["Agent Health", ov.agentHealth]
  ]
    .map(
      ([label, metric]) => `
      <article class="kpi-card">
        <div class="kpi-head">
          <span class="kpi-label">${escapeHtml(label)}</span>
          <span class="badge ${badgeClass(metric.epistemicStatus)}">${escapeHtml(metric.epistemicStatus)}</span>
        </div>
        <div class="kpi-value">${escapeHtml(formatKpiValue(metric))}</div>
      </article>`
    )
    .join("\n");

  const deadlinesHtml =
    Array.isArray(ov.upcomingDeadlines.value) && ov.upcomingDeadlines.value.length > 0
      ? ov.upcomingDeadlines.value
          .map(
            (d) =>
              `<li><span>${escapeHtml(d.title)}</span><time>${escapeHtml(d.deadline)}</time></li>`
          )
          .join("\n")
      : `<li class="empty">No upcoming verified deadlines recorded.</li>`;

  const navSectionsHtml = state.navigation
    .filter((item) => item.id !== "overview")
    .map(
      (item) => `
      <section id="${escapeHtml(item.id)}" class="panel">
        <h2>${escapeHtml(item.label)}</h2>
        <p class="panel-note">Backed by live Nia Capital OS module state. Unconnected stores display UNAVAILABLE.</p>
      </section>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(state.identity.brand)} — ${escapeHtml(state.identity.organization)}</title>
  <style>
    :root {
      --bg-black: #05060a;
      --bg-navy: #080d1a;
      --bg-card: #0f172a;
      --gold: #d4af37;
      --gold-soft: #f3d27a;
      --text: #f8fafc;
      --muted: #94a3b8;
      --border: rgba(212, 175, 55, 0.28);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top right, #111c3a 0%, var(--bg-navy) 45%, var(--bg-black) 100%);
      color: var(--text);
      min-height: 100vh;
    }
    .layout { display: grid; grid-template-columns: 1fr; min-height: 100vh; }
    .sidebar {
      background: rgba(5, 6, 10, 0.92);
      border-bottom: 1px solid var(--border);
      padding: 1rem;
    }
    .brand { color: var(--gold-soft); font-weight: 700; letter-spacing: 0.08em; font-size: 0.95rem; }
    .org { color: var(--text); font-size: 1.1rem; font-weight: 600; margin-top: 0.2rem; }
    .node { color: var(--gold); font-size: 0.72rem; letter-spacing: 0.14em; margin-top: 0.25rem; }
    .nav-grid { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 1rem; }
    .nav-item {
      color: var(--muted);
      text-decoration: none;
      font-size: 0.8rem;
      padding: 0.4rem 0.65rem;
      border-radius: 6px;
      border: 1px solid transparent;
    }
    .nav-item:hover { color: var(--gold-soft); border-color: var(--border); background: rgba(212, 175, 55, 0.08); }
    .main { padding: 1.25rem; display: flex; flex-direction: column; gap: 1.25rem; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.85rem; }
    .kpi-card, .panel {
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 1rem;
    }
    .kpi-head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .kpi-label { font-size: 0.75rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    .kpi-value { font-size: 1.45rem; font-weight: 700; color: var(--gold-soft); margin-top: 0.55rem; }
    .badge { font-size: 0.62rem; font-weight: 700; padding: 0.15rem 0.4rem; border-radius: 4px; letter-spacing: 0.05em; }
    .badge-verified { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.45); }
    .badge-estimated { background: rgba(212, 175, 55, 0.18); color: var(--gold-soft); border: 1px solid var(--border); }
    .badge-unavailable { background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.35); }
    h2 { font-size: 1rem; color: var(--gold-soft); margin-bottom: 0.6rem; }
    .panel-note { font-size: 0.85rem; color: var(--muted); }
    .deadlines { list-style: none; display: flex; flex-direction: column; gap: 0.5rem; }
    .deadlines li { display: flex; justify-content: space-between; font-size: 0.85rem; color: var(--text); }
    .deadlines .empty { color: var(--muted); }
    .chat-panel { display: flex; flex-direction: column; gap: 0.65rem; }
    .chat-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .btn {
      background: linear-gradient(135deg, var(--gold), #a67c00);
      color: var(--bg-black);
      border: none;
      border-radius: 6px;
      padding: 0.45rem 0.8rem;
      font-weight: 700;
      font-size: 0.78rem;
      cursor: pointer;
    }
    .chat-input {
      width: 100%;
      background: var(--bg-black);
      border: 1px solid var(--border);
      color: var(--text);
      border-radius: 6px;
      padding: 0.65rem;
      font-size: 0.88rem;
    }
    @media (min-width: 960px) {
      .layout { grid-template-columns: 270px 1fr; }
      .sidebar { border-bottom: none; border-right: 1px solid var(--border); position: sticky; top: 0; height: 100vh; }
      .nav-grid { flex-direction: column; }
    }
  </style>
</head>
<body>
  <div class="layout">
    <aside class="sidebar">
      <div class="brand">${escapeHtml(state.identity.brand)}</div>
      <div class="org">${escapeHtml(state.identity.organization)}</div>
      <div class="node">${escapeHtml(state.identity.nodeStatus)}</div>
      <nav class="nav-grid" aria-label="Primary Navigation">
        ${navHtml}
      </nav>
    </aside>
    <main class="main">
      <section id="overview" class="panel">
        <h2>Executive Overview</h2>
        <div class="kpi-grid">
          ${kpiCards}
        </div>
      </section>
      <section class="panel">
        <h2>Upcoming Deadlines</h2>
        <ul class="deadlines">
          ${deadlinesHtml}
        </ul>
      </section>
      <section class="panel chat-panel" aria-label="Nia Executive Interface">
        <h2>Nia Executive Interface</h2>
        <input class="chat-input" type="text" placeholder="Ask Nia, request research, or draft an executive brief..." />
        <div class="chat-actions">
          <button class="btn" type="button" data-action="assign_task">Assign Task</button>
          <button class="btn" type="button" data-action="research">Research Request</button>
          <button class="btn" type="button" data-action="draft_document">Draft Document</button>
          <button class="btn" type="button" data-action="decision_summary">Decision Summary</button>
          <button class="btn" type="button" data-action="request_approval">Request Owner Approval</button>
        </div>
      </section>
      ${navSectionsHtml}
    </main>
  </div>
</body>
</html>`;
}

module.exports = { renderCommandCenterHtml };
