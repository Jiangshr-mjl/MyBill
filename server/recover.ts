// Offline test restore. This command never opens or replaces an existing database.
import { readFileSync, writeFileSync } from 'node:fs'
import { unlock } from '../shared/unlock.ts'
import { Database } from './database.ts'
import { aggregate, rowsFor } from '../shared/report.ts'
import { yuan } from '../shared/model.ts'
const [archive,keyFile,destination]=process.argv.slice(2)
if(!archive||!keyFile||!destination)throw new Error('用法  node server/recover.ts 副本.billbak 测试密钥.key 新数据库.sqlite')
const snapshot=await unlock(JSON.parse(readFileSync(archive,'utf8')),JSON.parse(readFileSync(keyFile,'utf8')))
writeFileSync(destination,'',{flag:'wx',mode:0o600})
const database=new Database(destination,Date.now,false)
try{
  const restored=database.restore(snapshot)
  const entries=database.entries(restored.id)
  const totals=aggregate(rowsFor(entries,snapshot.catalog,'cash'))
  console.log('独立恢复完成 · '+restored.label+' · 副本版本 '+snapshot.revision)
  console.log('在用 '+totals.count+' 笔，回收站 '+(entries.length-totals.count)+' 笔，修改历史 '+database.history(restored.id).length+' 条')
  console.log('收入 '+yuan(totals.income)+'，净支出 '+yuan(totals.expense)+'，结余 '+yuan(totals.balance))
} finally {database.close()}
