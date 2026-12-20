const fs=require('fs'),path=require('path');
const {createClient}=require(path.resolve('node_modules/@supabase/supabase-js'));
const env=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(l=>/^[A-Z_0-9]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).replace(/^"|"$/g,'')]));
const sb=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const acc=JSON.parse(fs.readFileSync(process.argv[2]+'/accounts.json','utf8'));
(async()=>{
 for(const k of Object.keys(acc)){const {data}=await sb.from('profiles').select('full_name,display_name,phone_number,form_level,country,school,welcome_back_version').eq('id',acc[k].id).single();console.log(k,JSON.stringify(data));}
 const g=await sb.from('groups').select('name').eq('tutor_id',acc.tutor.id);console.log('tutor class',JSON.stringify(g.data));
 const pa=await sb.from('tutor_payout_accounts').select('payout_metadata').eq('tutor_id',acc.tutor.id).maybeSingle();console.log('payout',JSON.stringify(pa.data));
})();
