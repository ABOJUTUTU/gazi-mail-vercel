import {readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import ts from 'typescript';
const root=resolve(import.meta.dirname,'..'),cache=new Map();
const data=s=>`data:text/javascript;base64,${Buffer.from(s).toString('base64')}`;
export async function load(relative){
 const path=resolve(root,relative);if(cache.has(path))return import(cache.get(path));
 let source=ts.transpileModule(await readFile(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [,specifier]of [...source.matchAll(/from ["']([^"']+)["']/g)]){
  let url;if(specifier==='./auth')url=data('export async function getCurrentUser(){return null;}');
  else if(specifier.startsWith('.')){const child=resolve(dirname(path),specifier+'.ts');await load(child);url=cache.get(child);}
  else url=import.meta.resolve(specifier);
  source=source.replaceAll(`from "${specifier}"`,`from "${url}"`).replaceAll(`from '${specifier}'`,`from '${url}'`);
 }
 const url=data(source);cache.set(path,url);return import(url);
}
