/** Add the two administrator-requested Bheem conveyance entries for 3 December 2026. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const WORK_DATE = "2026-12-03";
const REASON = "Administrator requested: Ankit Maini farm, DLF Chatterpur farms 10 km; Anurag Gupta farm, D-22 Pushpanjali farms 48 km.";
const APPLY = process.argv.includes("--apply");
async function main() {
  const employees = await prisma.employee.findMany({where:{name:{equals:"Bheem",mode:"insensitive"},status:"ACTIVE",deletedAt:null}});
  if (employees.length !== 1) throw new Error("Expected exactly one active Bheem.");
  const employee = employees[0];
  if (employee.vehicleType !== "BIKE" || !employee.defaultOriginSiteId) throw new Error("Bheem's vehicle or starting point changed.");
  const sites = await prisma.site.findMany({where:{status:"ACTIVE",deletedAt:null,OR:[{id:employee.defaultOriginSiteId},{name:"MAINI FARM"},{name:"ANURAG GUPTA"}]}});
  const origin = sites.find(s=>s.id===employee.defaultOriginSiteId);
  const maini = sites.find(s=>s.name==="MAINI FARM");
  const anurag = sites.find(s=>s.name==="ANURAG GUPTA");
  if (!origin || !maini || !anurag || sites.length !== 3) throw new Error("Expected unique showroom and matching farm sites.");
  const settings = await getSettings();
  const legs = [
    {from:origin,to:maini,fromName:origin.name,toName:"Ankit Maini Farm",fromAddress:origin.address,toAddress:"DLF Chatterpur Farms",km:10},
    {from:maini,to:anurag,fromName:"Ankit Maini Farm",toName:"Anurag Gupta Farm",fromAddress:"DLF Chatterpur Farms",toAddress:"D-22, Pushpanjali Farms",km:48},
  ];
  const data = legs.map((leg, sequence)=>({
    employeeId:employee.id,workDate:WORK_DATE,sequence,
    fromSiteId:leg.from.id,toSiteId:leg.to.id,fromName:leg.fromName,toName:leg.toName,
    fromAddress:leg.fromAddress,toAddress:leg.toAddress,
    fromLat:leg.from.latitude,fromLng:leg.from.longitude,toLat:leg.to.latitude,toLng:leg.to.longitude,
    locationType:"MASTER",distanceKm:leg.km,roadKm:null,
    haversineKm:Math.round(haversineMeters({lat:leg.from.latitude,lng:leg.from.longitude},{lat:leg.to.latitude,lng:leg.to.longitude})/10)/100,
    source:"MANUAL",manualDistance:true,manualReason:REASON,vehicleType:"BIKE",
    amount:computeLegAmount(leg.km,"BIKE",settings.rates),
  }));
  const readDay = (db: Pick<PrismaClient,"journey">) => db.journey.findMany({where:{employeeId:employee.id,workDate:WORK_DATE},orderBy:{sequence:"asc"}});
  const existing = await readDay(prisma);
  const matches = (rows:typeof existing) => rows.length===2 && rows.every((r,i)=>r.manualReason===REASON && r.sequence===i && r.fromSiteId===data[i].fromSiteId && r.toSiteId===data[i].toSiteId && r.distanceKm===data[i].distanceKm && r.amount===data[i].amount);
  if(matches(existing)){console.log("Both requested entries already exist; no changes made.");return;}
  if(existing.length)throw new Error("Existing entries found for this day; refusing to duplicate or overwrite.");
  if(await prisma.claim.findUnique({where:{employeeId_periodMonth:{employeeId:employee.id,periodMonth:"2026-12"}}}))throw new Error("December claim exists; review its totals before adding trips.");
  console.log(JSON.stringify(data.map(r=>({date:r.workDate,employee:employee.name,from:r.fromName,to:r.toName,km:r.distanceKm,amount:r.amount})),null,2));
  if(!APPLY){console.log("Dry run; use --apply to save.");return;}
  await prisma.$transaction(async tx=>{
    if((await readDay(tx)).length)throw new Error("Day changed before save.");
    for(const entry of data){
      const row=await tx.journey.create({data:entry});
      await tx.auditLog.create({data:{action:"CREATE",entity:"Journey",entityId:row.id,meta:JSON.stringify({source:"admin-journey-script",...entry})}});
    }
  },{isolationLevel:"Serializable",maxWait:10000,timeout:20000});
  const saved=await readDay(prisma);
  if(!matches(saved))throw new Error("Saved entries did not match the requested trips.");
  console.log(`Verified ${saved.length} entries: ${saved.reduce((n,r)=>n+r.distanceKm,0)} km, INR ${saved.reduce((n,r)=>n+r.amount,0)} total.`);
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>prisma.$disconnect());
