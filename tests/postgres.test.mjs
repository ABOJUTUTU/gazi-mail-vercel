import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './module-helper.mjs';
const {getDatabase,compileQuery}=await load('lib/database.ts');
const mail=await load('lib/server-mail.ts');const {DEFAULT_SETTINGS}=await load('lib/types.ts');
const enabled=Boolean(process.env.DATABASE_URL),db=enabled?getDatabase():null;
const owners=[];
async function fixture(){const ownerId=`qa_mail_${crypto.randomUUID()}`;owners.push(ownerId);const ctx={db,ownerId,apiKey:'fake-brevo-test-key'};const contact=await mail.createContact(ctx,{name:'QA Contact',company:'QA',email:'qa@example.test',basis:'requested',evidence:'Explicitly requested test proposal; provider is mocked.',status:'active',notes:''});const draft=await mail.saveDraft(ctx,{contactId:contact.id,subject:'QA reviewed proposal',body:'This is a mocked-provider test; no mail may be submitted.'});return {ctx,contact,draft,send:{draftId:draft.id,idempotencyKey:crypto.randomUUID(),confirmed:true,reviewedDraftUpdatedAt:draft.updatedAt,reviewedRecipientEmail:contact.email,reviewedSettings:{...DEFAULT_SETTINGS}}};}
after(async()=>{if(!db)return;for(const ownerId of owners)await db.batch(['mail_messages','mail_drafts','mail_contacts','mail_settings'].map(table=>db.prepare(`DELETE FROM ${table} WHERE owner_id=?`).bind(ownerId)));});
test('SQL dialect preserves aliases, literals and null-safe reminder comparisons',()=>{
 assert.equal(compileQuery("SELECT sender_email AS senderEmail, 'IS ?' AS literal WHERE next_action_on IS ?"),"SELECT sender_email AS \"senderEmail\", 'IS ?' AS \"literal\" WHERE next_action_on IS NOT DISTINCT FROM $1");
});
test('real PostgreSQL mail workflow with intercepted provider submissions',{skip:!enabled},async t=>{
 await t.test('workspace aliases and persisted draft/contact fields remain owner-scoped',async()=>{const f=await fixture();const state=await mail.workspace(f.ctx);assert.equal(state.contacts[0].createdAt,f.contact.createdAt);assert.equal(state.contacts[0].followUpsPaused,false);assert.equal(state.drafts[0].contactId,f.contact.id);assert.equal((await mail.workspace({...f.ctx,ownerId:'unrelated-owner'})).contacts.length,0);});
 await t.test('duplicate concurrent submissions have exactly one provider call and null-safe reminder consumption',async()=>{
  const f=await fixture();let sends=0;const original=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{const u=new URL(typeof url==='string'?url:url.url??url);if(u.origin!=='https://api.brevo.com')return original(url,init);
   assert.equal(init.headers['api-key'],'fake-brevo-test-key');
   if(u.pathname==='/v3/senders')return Response.json({senders:[{active:true,email:DEFAULT_SETTINGS.senderEmail}]});
   assert.equal(u.pathname,'/v3/smtp/email');sends++;return Response.json({messageId:'<mocked-gazi@example.test>'},{status:201});};
  try{const result=await Promise.all([mail.sendMessage(f.ctx,f.send),mail.sendMessage(f.ctx,{...f.send,idempotencyKey:crypto.randomUUID()})]);assert.equal(sends,1);assert.equal(result[0].id,result[1].id);const state=await mail.workspace(f.ctx);assert.equal(state.messages.length,1);assert.equal(state.messages[0].status,'accepted');assert.equal(state.drafts.length,0);assert.equal(state.contacts[0].nextActionOn,null);}finally{globalThis.fetch=original;}
 });
 await t.test('a failed transaction rolls back earlier mail changes',async()=>{const f=await fixture();await assert.rejects(db.batch([db.prepare('UPDATE mail_contacts SET notes=? WHERE id=?').bind('must roll back',f.contact.id),db.prepare('INSERT INTO mail_contacts(id) VALUES(?)').bind(crypto.randomUUID())]));assert.equal((await mail.workspace(f.ctx)).contacts[0].notes,'');});
});
