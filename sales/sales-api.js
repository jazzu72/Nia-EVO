const express = require("express");
const router = express.Router();

const sales = require("./sales-engine");
const niaSales = require("./nia-sales-engine");

router.post("/qualify", (req, res) => {
  try {
    res.json(sales.qualifyLead(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok:false, error:err.message });
  }
});

router.get("/pipeline", (req, res) => {
  try {
    res.json(sales.pipeline());
  } catch (err) {
    res.status(500).json({ ok:false, error:err.message });
  }
});

router.post("/analyze", (req, res) => {
  try {
    res.json(niaSales.analyzeLead(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok:false, error:err.message });
  }
});

router.get("/status", (req, res) => {
  try {
    res.json({
      ok: true,
      engine: "nia-sales",
      available: Object.keys(niaSales).sort()
    });
  } catch (err) {
    res.status(500).json({ ok:false, error:err.message });
  }
});

module.exports = router;
