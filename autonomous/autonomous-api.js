const express=require("express");

const router=express.Router();
const { requireOwnerAuth } = require("../owner-auth-middleware");

const nia =
require("./nia-loop");


router.post("/run",requireOwnerAuth,(req,res)=>{

    res.json(
        nia.execute(req.body)
    );

});


module.exports=router;
