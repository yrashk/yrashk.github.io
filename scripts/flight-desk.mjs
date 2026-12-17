// Run from the repo root. Pipe the page password on stdin, never as an argument.
// node scripts/flight-desk.mjs unpack /private/path
// Edit flights.ttl and/or best.rq outside the checkout. Preserve the namespace,
// offer properties and units (2027 Jan out, Feb back, 0 one-way, USD, minutes).
// node scripts/flight-desk.mjs pack /private/path
// Commit only the encrypted index.html. Build and check as usual.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createCipheriv,createDecipheriv,pbkdf2Sync,randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {openEngine} from './atlas.mjs'
const [action,dir]=process.argv.slice(2)
if(!dir||!['pack','unpack'].includes(action)||resolve(dir).startsWith(process.cwd())) throw Error('Choose pack or unpack and a private directory outside the checkout')
const page='site/static/-/yvr-sfo-q1-trip/index.html'
const source=readFileSync(page,'utf8')
const encoded=source.match(/atob\("([A-Za-z0-9+/=]+)"\)/)[1]
const buf=Buffer.from(encoded,'base64'),password=readFileSync(0,'utf8').trim().normalize('NFC')
const key=salt=>pbkdf2Sync(password,salt,1200000,32,'sha256')
const decrypt=createDecipheriv('aes-256-gcm',key(buf.subarray(0,16)),buf.subarray(16,28))
decrypt.setAuthTag(buf.subarray(-16))
const data=JSON.parse(Buffer.concat([decrypt.update(buf.subarray(28,-16)),decrypt.final()]).toString())
const turtle=join(dir,'flights.ttl'),rule=join(dir,'best.rq')
if(action==='unpack'){
 mkdirSync(dir,{recursive:true,mode:0o700})
 writeFileSync(turtle,data.ttl,{mode:0o600,flag:'wx'})
 writeFileSync(rule,data.query,{mode:0o600,flag:'wx'})
}else{
 data.ttl=readFileSync(turtle,'utf8')
 data.query=readFileSync(rule,'utf8')
 const db=await openEngine()
 db.loadTurtle(data.ttl+'\n<urn:trip:prefs> <urn:trip:target> 14 ; <urn:trip:restHours> 24 ; <urn:trip:direct> 1 ; <urn:trip:bagCost> 0 ; <urn:trip:dayWeight> 30 ; <urn:trip:splitCost> 80 .')
 const result=db.query(data.query,{budgetMs:600})
 if(result.type!=='select'||!result.vars.includes('offer'))throw Error('Query must select ?offer')
 db.dispose()
 const salt=buf.subarray(0,16),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(salt),iv)
 const encrypted=Buffer.concat([salt,iv,cipher.update(JSON.stringify(data)),cipher.final(),cipher.getAuthTag()])
 writeFileSync(page,source.replace(encoded,encrypted.toString('base64')))
}
