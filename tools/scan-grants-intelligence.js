const {fetchGrants}=require("../connectors/grantsgov");
const {
  fundingUrgency,
  fundingRisk,
  opportunityScore,
  rankOpportunities,
  portfolioMetrics,
  executiveBrief
}=require("../intelligence/grant-intelligence");

async function main(){
  const result=await fetchGrants("small business");
  const data=result.results?.data || {};
  const hits=Array.isArray(data.oppHits)?data.oppHits:[];

  const records=hits.map(o=>{
    const closeDate=o.closeDate || null;

    const record={
      source:"grants.gov",
      id:String(o.id ?? ""),
      opportunityNumber:o.number ?? "",
      title:o.title ?? "",
      agency:o.agency ?? "",
      openDate:o.openDate ?? null,
      closeDate,
      deadline:closeDate,
      status:o.oppStatus ?? "",
      documentType:o.docType ?? "",
      cfda:o.cfdaList ?? [],
      state:"DISCOVERED",
      verified:false,
      eligible:false,
      applicationComplete:false,
      humanApproval:false,
      submitted:false
    };

    record.urgency=fundingUrgency(record);
    record.risk=fundingRisk(record);
    record.opportunity=opportunityScore(record);

    return record;
  });

  console.log("NIA GRANTS INTELLIGENCE: ONLINE");
  console.log("LIVE OPPORTUNITIES:",records.length);
  console.log("TOTAL MATCHES:",data.hitCount ?? "UNKNOWN");
  console.log("");
  console.log("PORTFOLIO:");
  console.log(JSON.stringify(portfolioMetrics(records),null,2));
  console.log("");
  console.log("TOP OPPORTUNITIES:");
  console.log(JSON.stringify(rankOpportunities(records).slice(0,5),null,2));
  console.log("");
  console.log("EXECUTIVE BRIEF:");
  console.log(JSON.stringify(executiveBrief(records),null,2));
}

main().catch(err=>{
  console.error("GRANTS INTELLIGENCE: FAILED");
  console.error(err.message);
  process.exit(1);
});
