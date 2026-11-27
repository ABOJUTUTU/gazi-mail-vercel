import {readFile} from 'node:fs/promises';
import {neon} from '@neondatabase/serverless';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required.');
const sql=neon(process.env.DATABASE_URL);
try{
 const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
 await sql.transaction(tx=>[
  ...schema.split(';').map(s=>s.trim()).filter(Boolean).map(statement=>tx.query(statement)),
  tx.query('CREATE TABLE IF NOT EXISTS mail_schema_migrations(id text PRIMARY KEY,applied_at text NOT NULL)'),
  tx.query('INSERT INTO mail_schema_migrations(id,applied_at) VALUES($1,$2) ON CONFLICT DO NOTHING',['0001-standalone-postgres',new Date().toISOString()])
 ],{isolationLevel:'Serializable'});
 console.log('Gazi Mail database schema ready. No contacts, drafts, or messages were seeded.');
}catch(error){console.error('Database migration failed.',{code:(error as {code?:string}).code??'connection_error'});process.exitCode=1;}
