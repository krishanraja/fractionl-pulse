// Validate before scoring. Missing arrays or an invalid member invalidate the
// whole generation. No topics is a separate outcome and never clears a week.
const object = (v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text = (v:unknown):v is string=>typeof v==='string' && !!v.trim() && v.length<=2000;
export function validateRadar(v:unknown,size:number):boolean {
  if (!Number.isSafeInteger(size) || size<1 || size>450 || !object(v) ||
      !Array.isArray(v.topics) || v.topics.length<1 || v.topics.length>12 ||
      !Array.isArray(v.questions) || v.questions.length>40 ||
      !Array.isArray(v.saturated) || v.saturated.length>6 || !v.saturated.every(text)) return false;
  const slugs = new Set<string>();
  for(const t of v.topics){
    if(!object(t)||!text(t.label)||!text(t.summary)||!text(t.slug)||t.slug.length>60||
       !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t.slug)||slugs.has(t.slug)||
       (t.role!==undefined&&!text(t.role))||(t.taxonomy!==undefined&&!text(t.taxonomy))||
       !Array.isArray(t.doc_indices)||!t.doc_indices.length||new Set(t.doc_indices).size!==t.doc_indices.length||
       !t.doc_indices.every(i=>Number.isSafeInteger(i)&&i>=0&&i<size)||
       !Array.isArray(t.angles)||t.angles.length>3||!t.angles.length||
       !t.angles.every(a=>object(a)&&text(a.angle)&&text(a.format)&&text(a.rationale))) return false;
    slugs.add(t.slug);
  }
  return v.questions.every(q=>object(q)&&text(q.question)&&q.question.length<=280&&
    text(q.topic_slug)&&slugs.has(q.topic_slug)&&typeof q.is_new==='boolean');
}
export function validReceipt(v:unknown,id:string,week:string,topics:number,questions:number){
  return object(v)&&v.status==='published'&&v.generation_id===id&&v.week_start===week&&
    Number.isSafeInteger(topics)&&topics>0&&Number.isSafeInteger(questions)&&questions>=0&&
    v.topics===topics&&v.questions===questions&&v.ok!==false&&!v.error;
}
type Cursor = {offset:number;weeks:number;since:string;revision:string};
export function writeCursor(c:Cursor){
  return btoa(JSON.stringify(c)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function readCursor(raw:string|null,weeks:number):Cursor|null|'invalid' {
  if(raw===null)return null;
  if(!/^[\w-]{1,360}$/.test(raw))return 'invalid';
  try{
    const c=JSON.parse(atob(raw.replace(/-/g,'+').replace(/_/g,'/')));
    if(Object.keys(c).length!==4||c.weeks!==weeks||!Number.isInteger(weeks)||weeks<1||weeks>26||
       !Number.isSafeInteger(c.offset)||c.offset<1||c.offset>1_000_000||
       !/^\d{4}-\d\d-\d\d$/.test(c.since)||new Date(c.since).toISOString().slice(0,10)!==c.since||
       typeof c.revision!=='string'||!/^[0-9a-f]{32}$/.test(c.revision))return 'invalid';
    return c;
  }catch{return 'invalid';}
}
