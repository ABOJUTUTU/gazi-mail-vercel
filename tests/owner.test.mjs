import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=ts.transpileModule(await readFile(new URL('../lib/owner.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {ownsWorkspace}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
test('only the configured verified owner can access mail data',()=>{
 const prior=process.env.GAZI_MAIL_OWNER_EMAIL;process.env.GAZI_MAIL_OWNER_EMAIL='owner@example.test';
 try{assert.equal(ownsWorkspace('owner@example.test',true),true);assert.equal(ownsWorkspace(' OWNER@EXAMPLE.TEST ',true),true);assert.equal(ownsWorkspace('owner@example.test',false),false);assert.equal(ownsWorkspace('outsider@example.test',true),false);}finally{if(prior===undefined)delete process.env.GAZI_MAIL_OWNER_EMAIL;else process.env.GAZI_MAIL_OWNER_EMAIL=prior;}
});
