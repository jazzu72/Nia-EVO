
"use strict";

const express = require("express");
const engine = require("./proposal-engine");
const router = express.Router();

function failed(res, err) {
    const status = [400, 409].includes(err.status) ? err.status : 500;
    return res.status(status).json({
        error: status === 500 ? "PROPOSAL_DATA_UNAVAILABLE" : err.message
    });
}

router.post("/", (req, res) => {
    try {
        return res.json(engine.createProposal(req.body));
    } catch (err) {
        return failed(res, err);
    }
});

router.get("/", (req, res) => {
    try {
        return res.json(engine.list());
    } catch (err) {
        return failed(res, err);
    }
});

module.exports = router;
