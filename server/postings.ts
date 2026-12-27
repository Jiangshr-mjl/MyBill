import { createHash } from 'node:crypto'
import { plain } from '../shared/model.ts'
import { Postings as Core } from '../shared/postings.ts'
import type { PostingStore } from '../shared/postings.ts'
export { nextGross } from '../shared/postings.ts'
export type { Submission } from '../shared/postings.ts'
export class Postings<T extends PostingStore> extends Core<T> {
  constructor(db:T){
    super(db,draft=>createHash('sha256').update(JSON.stringify({...plain(draft),note:draft.note??''})).digest('hex'))
  }
}
