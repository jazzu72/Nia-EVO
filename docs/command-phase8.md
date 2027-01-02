# Nia Capital OS — Phase 8: Executive Command Center

## Design Identity
- **Header:** `NIA | CEO INTELLIGENCE` · `HOUSE OF JAZZU` · `NODE 23505 ONLINE`
- **Palette:** Deep navy (`#080d1a` / `#0f172a`), black (`#05060a`), metallic gold accents (`#d4af37` / `#f3d27a`).
- **Layout:** Responsive mobile-first CSS grid upgrading to a sticky sidebar on desktop (`>= 960px`).

## Epistemic Labeling & Auth
- `buildCommandCenterState()` requires an authenticated owner session (`authenticated: true, role: "owner"`).
- Every metric is tagged `VERIFIED`, `ESTIMATED`, or `UNAVAILABLE`—never fabricated sample metrics.
- All 12 navigation views and executive chat actions (`assign_task`, `research`, `draft_document`, `decision_summary`, `request_approval`) map directly to Phase 2–7 modules.
