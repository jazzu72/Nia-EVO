const express=require("express");

const router=express.Router();
const { requireOwnerAuth } = require("../owner-auth-middleware");

const loop =
require("./sales-loop-engine");


router.post("/run",requireOwnerAuth,(req,res)=>{

    res.json(
        loop.run()
    );

});


router.get("/status",(req,res)=>{

    res.json({

        system:
        "Nia Autonomous Sales Loop",

        status:
        "ONLINE"

    });

});


module.exports=router;
