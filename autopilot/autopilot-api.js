const express=require("express");

const router=express.Router();
const { requireOwnerAuth } = require("../owner-auth-middleware");

const engine=require("./revenue-autopilot");


router.post("/run",requireOwnerAuth,(req,res)=>{

    res.json(
        engine.processProspect(req.body)
    );

});


module.exports=router;
