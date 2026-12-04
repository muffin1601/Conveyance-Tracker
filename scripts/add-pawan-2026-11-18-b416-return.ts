/** Add the missing 18 November B-416 -> Head Office return for Pawan. */
import 'dotenv/config';
import { prisma } from '../src/lib/prisma';
import { calculateRoadDistance, isRoadDistance } from '../src/lib/routing';
import { computeLegAmount } from '../src/lib/conveyance';
import { getSettings } from '../src/lib/settings';
import { haversineMeters } from '../src/lib/gps';

const date = '2026-11-18';
const employeeId = 'cmron5unm004sbvc43jyw0sw7';
const sourceId = 'cmwlqbarl0006k1080t8fknf9';
const key = 'admin-pawan-2026-11-18-b416-return';
const apply = process.argv.includes('--apply');
async function main() {
  const existing = await prisma.journey.findUnique({where:{clientVisitId:key}});
  if (existing) { console.log('Return entry already exists:', JSON.stringify(existing)); return; }
  const day = await prisma.journey.findMany({where:{employeeId,workDate:date},orderBy:{sequence:'asc'}});
  if(day.length !== 1 || day[0].id !== sourceId || day[0].toName !== 'B-416 New Friends Colony' || day[0].vehicleType !== 'BIKE') throw new Error('Day differs from the reviewed B-416 record.');
  const last = day[0];
  if(last.toLat == null || last.toLng == null) throw new Error('Missing origin coordinates.');
  const offices = await prisma.site.findMany({where:{isOffice:true,status:'ACTIVE',deletedAt:null}});
  if(offices.length !== 1) throw new Error('Expected one active Head Office.');
  const office = offices[0];
  const route = await calculateRoadDistance({origin:{latitude:last.toLat,longitude:last.toLng},destination:office});
  if(!route.routeAvailable || !isRoadDistance(route.source)) throw new Error('No measured road distance available.');
  const amount = computeLegAmount(route.distanceKm,'BIKE',(await getSettings()).rates);
  const data = {
    employeeId,workDate:date,fromSiteId:last.toSiteId,fromCustomLocationId:last.toCustomLocationId,
    toSiteId:office.id,fromName:last.toName,toName:office.name,
    fromAddress:last.toAddress,toAddress:office.address,
    fromLat:last.toLat,fromLng:last.toLng,toLat:office.latitude,toLng:office.longitude,
    locationType:'MASTER',sequence:last.sequence+1,loginAt:last.loginAt,
    distanceKm:route.distanceKm,roadKm:route.distanceKm,
    haversineKm:Math.round(haversineMeters({lat:last.toLat,lng:last.toLng},{lat:office.latitude,lng:office.longitude})/10)/100,
    durationMin:Math.round(route.durationSeconds/60),source:route.source,vehicleType:'BIKE',amount,clientVisitId:key,
  };
  console.log(JSON.stringify({mode:apply?'apply':'dry run',route:`${data.fromName} -> ${data.toName}`,date,distanceKm:data.distanceKm,amount,source:route.source}));
  if(!apply)return;
  const created = await prisma.$transaction(async tx=>{
    const current = await tx.journey.findMany({where:{employeeId,workDate:date},orderBy:{sequence:'asc'}});
    if(JSON.stringify(current)!==JSON.stringify(day))throw new Error('Day changed during preparation.');
    const entry = await tx.journey.create({data});
    await tx.auditLog.create({data:{action:'CREATE',entity:'Journey',entityId:entry.id,meta:JSON.stringify({source:'admin-journey-script',reason:'User requested missing OUT entry from B-416 to Head Office on 18 November 2026.',employeeId,workDate:date,sourceJourneyId:sourceId,distanceKm:data.distanceKm,amount,actualArrivalTime:'not supplied'})}});
    return entry;
  },{maxWait:10000,timeout:20000});
  const saved = await prisma.journey.findUniqueOrThrow({where:{id:created.id}});
  if(saved.clientVisitId!==key || saved.toSiteId!==office.id || saved.workDate!==date)throw new Error('Verification failed.');
  console.log('Verified saved return entry:',JSON.stringify({id:saved.id,from:saved.fromName,to:saved.toName,date:saved.workDate,distanceKm:saved.distanceKm,amount:saved.amount}));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect());
