const https=require("https");

function fetchGrants(keyword="business"){

  return new Promise((resolve,reject)=>{

    const body=JSON.stringify({
      keyword,
      rows:25,
      startRecordNum:0
    });

    const req=https.request(
      "https://api.grants.gov/v1/api/search2",
      {
        method:"POST",
        timeout:15000,
        headers:{
          "Content-Type":"application/json",
          "Content-Length":Buffer.byteLength(body)
        }
      },
      res=>{

        let data="";

        if(res.statusCode<200 || res.statusCode>=300){
          return reject(
            new Error(
              `GRANTS_API_HTTP_${res.statusCode}`
            )
          );
        }

        res.on("data",chunk=>data+=chunk);

        res.on("end",()=>{

          try{

            if(!data || !data.trim())
              throw new Error("EMPTY_RESPONSE");

            const json=JSON.parse(data);

            resolve({
              success:true,
              timestamp:new Date().toISOString(),
              source:"grants.gov",
              results:json
            });

          }catch(err){

            reject(
              new Error(
                `INVALID_API_RESPONSE: ${err.message}`
              )
            );

          }

        });

      }
    );

    req.on("timeout",()=>{
      req.destroy();
      reject(new Error("API_TIMEOUT"));
    });

    req.on("error",err=>{
      reject(
        new Error(
          `API_CONNECTION_ERROR: ${err.message}`
        )
      );
    });

    req.write(body);
    req.end();

  });

}

module.exports={fetchGrants};

if(require.main===module){

  fetchGrants("small business")
    .then(r=>{
      console.log("API STATUS: ONLINE");
      const data=r.results?.data || {};
      const hits=Array.isArray(data.oppHits) ? data.oppHits : [];

      const normalized=hits.map(o=>({
        source:"grants.gov",
        id:String(o.id ?? ""),
        opportunityNumber:o.number ?? "",
        title:o.title ?? "",
        agency:o.agency ?? o.agencyName ?? o.agency?.label ?? o.agency?.name ?? "",
        openDate:o.openDate ?? null,
        closeDate:o.closeDate || null,
        status:o.oppStatus ?? "",
        documentType:o.docType ?? "",
        cfda:o.cfdaList ?? [],
        raw:o
      }));

      console.log("API STATUS: ONLINE");
      console.log("RESULT COUNT:",hits.length);
      console.log("TOTAL MATCHES:",data.hitCount ?? "UNKNOWN");
      console.log("SOURCE:",r.source);
      if(normalized[0]){
        console.log("FIRST NORMALIZED OPPORTUNITY:");
        console.log(JSON.stringify(normalized[0],null,2));
      }
    })
    .catch(err=>{
      console.error("API STATUS: FAILED");
      console.error(err.message);
      process.exit(1);
    });

}
