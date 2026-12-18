// Creates four STAGING-only welcome-back test accounts. Refuses any other project.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {createClient}=require(path.resolve('node_modules/@supabase/supabase-js'));
const env=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(l=>/^[A-Z_0-9]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).replace(/^"|"$/g,'')]));
const REF='thjsdcbzlvjradczhgso';
if(!env.NEXT_PUBLIC_SUPABASE_URL.includes(REF)) throw new Error('not staging');
const sb=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const pw=()=>crypto.randomBytes(9).toString('base64').replace(/[+/=]/g,'x')+'A1!';
const A0=[
 {key:'tutor',email:'jovangoodluck+wbtutor@myitutor.com',username:'wbtutor26',name:'Wbtutor',role:'tutor',extra:{tutor_verification_status:'VERIFIED',tutor_verified_at:new Date().toISOString(),welcome_back_version:0}},
 {key:'student',email:'jovangoodluck+wbstudent@myitutor.com',username:'wbstudent26',name:'Wbstudent',role:'student',extra:{billing_mode:'self_allowed',form_level:null,country:null,welcome_back_version:0}},
 {key:'parent',email:'jovangoodluck+wbparent@myitutor.com',username:'wbparent26',name:'Wbparent',role:'parent',extra:{welcome_back_version:0}},
 {key:'control',email:'jovangoodluck+wbdone@myitutor.com',username:'wbdone26',name:'Done Student',role:'student',extra:{billing_mode:'self_allowed',form_level:'Form 4',welcome_back_version:1}},
];
// WB_PEOPLE="liam:liamrampersad,arjun:arjunrambally" makes a tutor, a student and a parent for each person
// (liamrampersad+tutor@myitutor.com ...), all pending the Welcome back flow, instead of the four fixed accounts.
const PEOPLE=(process.env.WB_PEOPLE||'').split(',').filter(Boolean).map(x=>x.split(':'));
const A=PEOPLE.length?PEOPLE.flatMap(([label,base])=>{
 const cap=label[0].toUpperCase()+label.slice(1);
 return [
  {key:label+'-tutor',email:`${base}+tutor@myitutor.com`,username:`${label}tutor26`,name:cap,role:'tutor',extra:{tutor_verification_status:'VERIFIED',tutor_verified_at:new Date().toISOString(),welcome_back_version:0}},
  {key:label+'-student',email:`${base}+student@myitutor.com`,username:`${label}student26`,name:cap,role:'student',extra:{billing_mode:'self_allowed',form_level:null,country:null,welcome_back_version:0}},
  {key:label+'-parent',email:`${base}+parent@myitutor.com`,username:`${label}parent26`,name:cap,role:'parent',extra:{welcome_back_version:0}},
 ];
}):A0;
(async()=>{
 const only=(process.env.WB_ONLY||'').split(',').filter(Boolean);
 const prev=(()=>{try{return JSON.parse(fs.readFileSync(process.argv[2],'utf8'));}catch{return {};}})();
 const out=only.length?{...prev}:{};
 let page=1,users=[];for(;;){const {data}=await sb.auth.admin.listUsers({page,perPage:1000});users=users.concat(data.users);if(data.users.length<1000)break;page++;}
 for(const a of A){
  if(only.length&&!only.includes(a.key)) continue;
  const password=pw();
  let u=users.find(x=>(x.email||'').toLowerCase()===a.email);
  if(u){const {error}=await sb.auth.admin.updateUserById(u.id,{password,email_confirm:true});if(error)throw error;}
  else{const {data,error}=await sb.auth.admin.createUser({email:a.email,password,email_confirm:true,user_metadata:{full_name:a.name,username:a.username,role:a.role,terms_accepted:true}});if(error)throw error;u=data.user;}
  const taken=await sb.from('profiles').select('id').ilike('username',a.username).neq('id',u.id).maybeSingle();
  if(taken.data) throw new Error('username taken '+a.username);
  const {error:pe}=await sb.from('profiles').upsert({id:u.id,email:a.email,full_name:a.name,display_name:a.name,username:a.username,role:a.role,country:a.extra.country===null?null:'TT',phone_number:null,terms_accepted:true,terms_accepted_at:new Date().toISOString(),is_test_data:true,is_suspended:false,marketing_consent:false,marketing_consent_at:new Date().toISOString(),marketing_consent_source:'test_account_script',...a.extra},{onConflict:'id'});
  if(pe) throw new Error(a.key+' profile: '+pe.message);
  out[a.key]={email:a.email,password,id:u.id,username:a.username};
 }
 // tutor extras: a short-named class and a payout account with no address (for every seeded tutor)
 for(const acct of A.filter(x=>x.role==='tutor'&&(!only.length||only.includes(x.key)))){
 const t=out[acct.key].id;
 await sb.from('groups').delete().eq('tutor_id',t);
 const g=await sb.from('groups').insert({name:'Ma',tutor_id:t,subject:'Mathematics',form_level:'FORM_4'}).select('id').single();
 if(g.error) throw new Error('group: '+g.error.message);
 // a second class that already has an end date, to prove only the first one is asked
 const end=new Date();end.setMonth(end.getMonth()+6);
 const g2=await sb.from('groups').insert({name:'Form 4 Chemistry with Asha',tutor_id:t,subject:'Chemistry',end_date:end.toISOString().slice(0,10)});
 if(g2.error) console.log('second class note:',g2.error.message);
 await sb.from('tutor_payout_accounts').delete().eq('tutor_id',t);
 const pa=await sb.from('tutor_payout_accounts').insert({tutor_id:t,account_type:'savings',payout_currency:'TTD',payout_metadata:{}});
 if(pa.error) console.log('payout account insert note:',pa.error.message);
 out[acct.key].groupId=g.data.id;
 }
 fs.writeFileSync(process.argv[2],JSON.stringify(out,null,2));
 console.log('ok',Object.keys(out).join());
})().catch(e=>{console.log('ERR',e.message);process.exit(1);});
