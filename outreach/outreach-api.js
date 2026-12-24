const express=require("express");

const engine =
require("./outreach-engine");

const router=express.Router();
const { requireOwnerAuth } = require("../owner-auth-middleware");


router.post("/create",requireOwnerAuth,(req,res)=>{

    const msg =
    engine.queueOutreach(req.body);

    res.json({
        success:true,
        message:msg
    });

});


router.get("/queue",(req,res)=>{

    res.json(
        engine.getQueue()
    );

});


router.post("/approve/:id",requireOwnerAuth,(req,res)=>{

    const msg =
    engine.approveMessage(req.params.id);


    if(!msg)
        return res.status(404)
        .json({
            error:"Message not found"
        });


    res.json(msg);

});


module.exports=router;

