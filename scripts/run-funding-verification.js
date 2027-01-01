const fs=require("fs"),https=require("https"),http=require("http");

const input="data/funding/verification-workbench.json";
const output="data/funding/verified-opportunities.json";
const x=JSON.parse(fs.readFileSync(input,"utf8"));
const rows=x.opportunities||[];

function fetch(url){
  return new Promise((resolve,reject)=>{
    const u=new URL(url), lib=u.protocol==="https:"?https:http;
    const req=lib.get(url,{headers:{"User-Agent":"NIA-Funding-Verifier/1.0"}},r=>{
      let body="";
      r.on("data",d=>body+=d);
      r.on("end",()=>resolve({
        statusCode:r.statusCode,
        finalUrl:r.responseUrl||url,
        contentType:r.headers["content-type"]||null,
        body:body.slice(0,500000)
      }));
    });
    req.on("error",reject);
    req.setTimeout(20000,()=>{req.destroy(new Error("TIMEOUT"));});
  });
}

(async()=>{
  const verified=[];
  for(const v of rows){
    const url=v.officialUrl||null;
    const record={
      id:v.id,
      name:v.name,
      verificationStatus:"VERIFICATION_ATTEMPTED",
      officialSource:v.officialSource===true,
      officialUrl:url,
      checks:{
        sourceReachable:false,
        opportunityIdentity:false,
        eligibility:false,
        fundingAmount:false,
        deadline:false,
        geographicEligibility:false,
        entityEligibility:false,
        applicationPath:false
      },
      evidence:{},
      ownerReviewRequired:true,
      submissionAllowed:false,
      signingAllowed:false,
      financialExecutionAllowed:false,
      moneyMovementAllowed:false
    };

    if(!url){
      record.verificationStatus="NO_OFFICIAL_URL";
      verified.push(record);
      continue;
    }

    try{
      const r=await fetch(url);
      record.checks.sourceReachable=Number(r.statusCode)>=200&&Number(r.statusCode)<400;
      record.evidence.httpStatus=r.statusCode;
      record.evidence.contentType=r.contentType;
      record.evidence.checkedUrl=url;
      record.evidence.checkedAt=new Date().toISOString();

      const text=r.body.replace(/<script[\s\S]*?<\/script>/gi," ")
                      .replace(/<style[\s\S]*?<\/style>/gi," ")
                      .replace(/<[^>]+>/g," ")
                      .replace(/\s+/g," ").trim();

      record.evidence.excerpt=text.slice(0,4000);

      const low=text.toLowerCase();
      record.checks.opportunityIdentity=
        /grant|funding|award|innovation|program|application/i.test(text);

      record.checks.fundingAmount=
        /\$[\d,]+(?:\.\d+)?|\b(?:up to|amount|award)\b/i.test(text);

      record.checks.deadline=
        /deadline|due date|application period|applications? (?:open|close)|ongoing/i.test(text);

      record.checks.eligibility=
        /eligib|eligible|qualif|requirements?|who can apply/i.test(text);

      record.checks.geographicEligibility=
        /united states|u\.s\.|colorado|missouri|kansas|arizona|national|nationwide|state/i.test(text);

      record.checks.entityEligibility=
        /business|small business|nonprofit|organization|company|entrepreneur|institution|university/i.test(text);

      record.checks.applicationPath=
        /apply|application|submit|funding request|how to apply/i.test(text);

      const required=[
        "sourceReachable","opportunityIdentity","eligibility",
        "fundingAmount","deadline","geographicEligibility",
        "entityEligibility","applicationPath"
      ];

      record.verificationStatus=required.every(k=>record.checks[k])
        ?"READY_FOR_OWNER_REVIEW"
        :"PARTIALLY_VERIFIED";

    }catch(err){
      record.verificationStatus="SOURCE_CHECK_FAILED";
      record.evidence.error=String(err.message||err);
    }

    verified.push(record);
    console.log(`${record.verificationStatus} | ${record.name}`);
  }

  const out={
    ok:true,
    version:"1.0",
    generatedAt:new Date().toISOString(),
    organization:"House of Jazzu",
    mode:"OWNER_REVIEW_ONLY",
    total:verified.length,
    opportunities:verified,
    safety:{
      submissionAllowed:false,
      signingAllowed:false,
      financialExecutionAllowed:false,
      moneyMovementAllowed:false,
      automaticApprovalAllowed:false,
      ownerApprovalRequired:true,
      ownerSignatureRequired:true
    }
  };

  fs.mkdirSync("data/funding",{recursive:true});
  fs.writeFileSync(output,JSON.stringify(out,null,2));
  console.log("\n===== NIA VERIFICATION ENGINE COMPLETE =====");
  console.log("Candidates:",verified.length);
  console.log("Ready for owner review:",verified.filter(v=>v.verificationStatus==="READY_FOR_OWNER_REVIEW").length);
  console.log("Partially verified:",verified.filter(v=>v.verificationStatus==="PARTIALLY_VERIFIED").length);
  console.log("Source failures:",verified.filter(v=>v.verificationStatus==="SOURCE_CHECK_FAILED").length);
  console.log("Written:",output);
  console.log("============================================");
})().catch(e=>{console.error("FATAL:",e);process.exit(1)});
