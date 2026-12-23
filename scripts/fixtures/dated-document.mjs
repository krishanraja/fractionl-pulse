import { datedPage } from '../../api/reading.ts';

// Render the actual anonymous citation page from the committed fixture,
// independently of any later API, measurement or routing fault.
export function datedDocument(url, snapshot, method) {
  const row = {
    date:snapshot.date, overall_score:snapshot.overall, demand_score:snapshot.demand,
    supply_score:snapshot.supply, momentum_score:snapshot.culture,
    confidence:snapshot.confidence, weights:snapshot.weights,
    metadata:{
      band:snapshot.band, method, data_quality:snapshot.dataQuality,
      sources:[...snapshot.contributors.filter(r => !r.carried).map(r=>r.source),'bls','fred','census_acs','openalex'],
      votes:snapshot.contributors.map(({source,pillar,value,asOf,carried})=>({source,pillar,value,as_of:asOf,carried})),
    },
  };
  return datedPage(new Request(url), {
    VITE_SUPABASE_URL:'https://fixture.invalid',VITE_SUPABASE_ANON_KEY:'synthetic-public',
  }, async()=>Response.json([row]));
}
