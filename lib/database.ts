import {neon, type NeonQueryFunction} from "@neondatabase/serverless";
export type RunResult={success:true;meta:{changes:number};results:Record<string,unknown>[]};
export function compileQuery(source:string):string{
 let index=0,state="plain",sql="",plain="";
 const flush=()=>{sql+=plain.replace(/\bAS\s+([a-z_][a-zA-Z0-9_]*)\b/g,(_m,name)=>`AS "${name}"`).replace(/\bIS\s+(\$\d+)/gi,'IS NOT DISTINCT FROM $1');plain="";};
 for(let i=0;i<source.length;i++){
  const ch=source[i],next=source[i+1];
  if(state==='single'){sql+=ch;if(ch==="'"&&next==="'"){sql+=next;i++;}else if(ch==="'")state='plain';continue;}
  if(state==='double'){sql+=ch;if(ch==='"'&&next==='"'){sql+=next;i++;}else if(ch==='"')state='plain';continue;}
  if(state==='line'){sql+=ch;if(ch==='\n')state='plain';continue;}
  if(state==='block'){sql+=ch;if(ch==='*'&&next==='/'){sql+=next;i++;state='plain';}continue;}
  if(ch==="'"||ch==='"'){flush();state=ch==="'"?'single':'double';sql+=ch;continue;}
  if(ch==='-'&&next==='-'){flush();state='line';sql+='--';i++;continue;}
  if(ch==='/'&&next==='*'){flush();state='block';sql+='/*';i++;continue;}
  plain+=ch==='?'?`$${++index}`:ch;
 }
 flush();
 if(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sql))sql=sql.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i,'INSERT INTO').replace(/;\s*$/,'')+' ON CONFLICT DO NOTHING';
 return sql;
}
export class Statement{
 constructor(readonly database:Database,readonly source:string,readonly values:unknown[]=[]){ }
 bind(...values:unknown[]){return new Statement(this.database,this.source,values);}
 async first<T=Record<string,unknown>>():Promise<T|null>{return (await this.database.query(this.source,this.values)).rows[0] as T??null;}
 async all<T=Record<string,unknown>>(){return {success:true as const,results:(await this.database.query(this.source,this.values)).rows as T[]};}
 async run():Promise<RunResult>{const r=await this.database.query(this.source,this.values);return {success:true,meta:{changes:r.rowCount??0},results:r.rows};}
}
export class Database{
 constructor(readonly sql:NeonQueryFunction<false,true>){ }
 prepare(source:string){return new Statement(this,source);}
 async query(source:string,values:unknown[]=[]){return this.sql.query(compileQuery(source),values,{fetchOptions:{signal:AbortSignal.timeout(20000)}});}
 async batch(statements:Statement[]):Promise<RunResult[]>{
  if(statements.some(s=>s.database!==this))throw Error('A transaction must use one database.');
  for(let attempt=0;;attempt++)try{
   const results=await this.sql.transaction(tx=>statements.map(s=>tx.query(compileQuery(s.source),s.values)),{isolationLevel:'Serializable',fullResults:true,fetchOptions:{signal:AbortSignal.timeout(20000)}});
   return results.map(r=>({success:true,meta:{changes:r.rowCount??0},results:r.rows}));
  }catch(error){if(!['40001','40P01'].includes((error as {code?:string}).code??'')||attempt>=4)throw error;await new Promise(r=>setTimeout(r,25*2**attempt));}
 }
}
let database:Database|undefined;
export function getDatabase(){if(!process.env.DATABASE_URL)throw Error('Mail storage is not configured.');return database??=new Database(neon(process.env.DATABASE_URL,{fullResults:true}));}
