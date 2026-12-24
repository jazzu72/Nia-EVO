const express=require("express");

const engine =
require("./intelligence/lead-generator");


const router=express.Router();
const { requireOwnerAuth } = require("../owner-auth-middleware");


router.post("/generate",requireOwnerAuth,(req,res)=>{

    res.json(
        engine.generateLead(req.body)
    );

});


router.get("/top",(req,res)=>{

    res.json(
        engine.topLeads()
    );

});


module.exports=router;
