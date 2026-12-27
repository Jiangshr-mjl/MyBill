export type Flow = 'expense' | 'income' | 'refund' | 'transfer'
export type Dimension = 'categories' | 'tags' | 'accounts'
export interface Item {
  id: string
  name: string
  disabled?: boolean
}
export interface Category extends Item {
  flow: 'expense' | 'income'
  parent?: string
  icon: string
  color: string
}
export interface Catalog {
  categories: Category[]
  accounts: Item[]
  tags: Item[]
  defaultAccount: string | null
  timeZone: string
}
export interface Data {
  kind: Flow
  cents: number
  date: string
  title: string
  category: string
  tags: string[]
  account: string | null
  original?: string
}
export interface Draft extends Data { note?: string }
export interface Entry extends Data {
  id: string
  version: number
  source: 'manual' | 'agent' | 'sample'
  created: number
  updated: number
  deleted: number | null
}
export type Complete = Entry & {note: string}
export interface History {
  id: string
  at: number
  actor: 'manual' | 'agent'
  action: 'edit' | 'delete' | 'restore'
  before: Complete
}
export type Change = {
  id: string
  version: number
  patch?: Partial<Pick<Data,'title'|'category'|'cents'|'date'|'account'|'tags'>>
}
export interface Proposal {
  id: string
  type: 'edit' | 'delete' | 'note'
  created: number
  expires: number
  targets: Change[]
  state: 'pending' | 'accepted' | 'rejected' | 'stale' | 'expired' | 'revoked' | 'used'
  before: Entry[]
  reason: string
}
export interface Book { id: string; label: string }
export interface State {
  book: Book
  revision: number
  configVersion: number
  catalog: Catalog
  entries: Entry[]
  proposals: Proposal[]
  agent: boolean
  full: boolean
  backup: { keyId?: string; last?: number; error?: string; version?: number }
}
export interface Pending {
  id: string
  book: string
  draft: Draft
  at: number
  status: 'queued' | 'review' | 'blocked'
  conflicts?: Entry[]
  error?: string
  allowSimilar?: boolean
}
export type View = 'cash' | 'cost'
export type Interval = 'day' | 'week' | 'month' | 'year' | 'custom'
export interface Range { start: string; end: string }
export interface Filter extends Range {
  view: View
  categories?: string[]
  exactCategory?: boolean
  accounts?: string[]
  tags?: string[]
  kind?: Flow | 'net' | ''
  search?: string
}
export type AddResult = { entry?: Entry; conflicts?: Entry[]; repeated?: boolean; retired?: boolean }
export const DAY = 86_400_000
export const RETAIN = DAY * 30
export class Issue extends Error {
  code: string
  constructor(message: string, code = 'invalid') { super(message); this.code = code }
}
export function check(test: unknown, message: string, code = 'invalid'): asserts test {
  if (!test) throw new Issue(message, code)
}
export const trimText = (s: unknown, limit: number, fallback = '') => {
  check(s == null || typeof s === 'string', '文字格式无效')
  const v = (s ?? fallback).trim()
  check(v.length <= limit, '文字不能超过 ' + limit + ' 个字符')
  return v
}
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id)
export const lookup = (items: Item[], id?: string | null) => items.find(i => i.id === id)?.name ?? '未指定'
export const accountsOf = (c: Catalog) => [...c.accounts, {id: '-', name: '未指定'}]
export const categoryOf = (c: Catalog, id: string) => c.categories.find(k => k.id === id)
export const rootId = (c: Catalog, id: string) => categoryOf(c,id)?.parent ?? id
export const flowLabel: Record<Flow, string> = { expense: '支出', income: '收入', transfer: '不计收支', refund: '退款' }
export function hierarchy(c: Catalog, id: string) {
  const k = categoryOf(c, id)
  return !k ? '未分类' : k.parent ? lookup(c.categories,k.parent) + ' / ' + k.name : k.name
}
const integerFormat=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0})
export function money(n:number,compact=false) {
  check(Number.isSafeInteger(n),'金额超出可准确显示的范围')
  const cents=Math.abs(n)%100
  return integerFormat.format(Math.trunc(Math.abs(n)/100))+(compact&&!cents?'':'.'+String(cents).padStart(2,'0'))
}
export const yuan = (n: number, compact = false) => (n < 0 ? '−' : '') + '¥' + money(n, compact)
export function parseMoney(s: string): number {
  check(/^\d{1,9}(\.\d{1,2})?$/.test(s.trim()), '请输入正金额，最多两位小数')
  const [units, fraction = ''] = s.trim().split('.')
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, '0'))
  check(cents > 0, '金额必须大于 0')
  return cents
}
export function plain(e: Draft): Data {
  return {
    kind: e.kind, date: e.date, cents: e.cents, title: e.title, category: e.category,
    tags: [...e.tags], account: e.account, ...(e.kind === 'refund' ? {original:e.original} : {})
  }
}
export function visible(e: Entry): Entry {
  return { ...plain(e), id:e.id, version:e.version, source:e.source, created:e.created, updated:e.updated, deleted:e.deleted }
}
export const datePattern = /^\d{4}-\d{2}-\d{2}$/
export const dayKey = (d: Date) => d.toISOString().slice(0,10)
export const isDate = (s: unknown): s is string => typeof s === 'string' && datePattern.test(s) && s >= '1900-01-01' && s <= '2199-12-31' && Number.isFinite(Date.parse(s)) && dayKey(new Date(s)) === s
export function today(tz = 'Asia/Shanghai', now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now)
  return ['year','month','day'].map(k => parts.find(p=>p.type===k)!.value).join('-')
}
export const addDays = (s: string, n: number) => dayKey(new Date(Date.parse(s)+n*DAY))
export const days = (a: string,b: string) => Math.round((Date.parse(b)-Date.parse(a))/DAY)+1
export function addMonths(s: string,n: number) {
  const d = new Date(s)
  const last = new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+n+1,0))
  last.setUTCDate(Math.min(d.getUTCDate(),last.getUTCDate()))
  return dayKey(last)
}
export function period(type: Interval, date: string, end = date): Range {
  const start = type === 'year' ? date.slice(0,4)+'-01-01' : type === 'month' ? date.slice(0,7)+'-01' :
    type === 'week' ? addDays(date,-((new Date(date).getUTCDay()+6)%7)) : date
  return { start, end: type === 'year' ? date.slice(0,4)+'-12-31' : type === 'month' ? addDays(addMonths(start,1),-1) :
    type === 'week' ? addDays(start,6) : type === 'custom' ? end : date }
}
export function focusDate(r:Range,now:string,previous?:string){
  if(previous&&isDate(previous)&&previous>=r.start&&previous<=r.end)return previous
  return r.start<=now&&now<=r.end?now:r.start
}
export function shift(type: Interval,r: Range, delta: number): Range {
  if(type === 'custom') {
    const offset = days(r.start,r.end)*delta
    return {start:addDays(r.start,offset),end:addDays(r.end,offset)}
  }
  return period(type, type==='month'||type==='year' ? addMonths(r.start,(type==='year'?12:1)*delta) : addDays(r.start,(type==='week'?7:1)*delta))
}
export function comparison(type:Interval,r:Range,now:string,yearly=false):Range {
  const partial = now >= r.start && now < r.end
  const base = yearly ? (type==='month'||type==='year' ? period(type,addMonths(r.start,-12)) :
    { start:addMonths(r.start,-12), end:addMonths(r.end,-12) }) : shift(type,r,-1)
  if (!partial) return base
  if(yearly || type==='year' || type==='month') return {...base,end:addMonths(now,yearly||type==='year'?-12:-1)}
  const to = addDays(base.start,days(r.start,now)-1)
  return {...base,end:to<base.end?to:base.end}
}
export function rangeLabel(r:Range,type:Interval) {
  if (type==='month') return r.start.slice(0,4)+'年'+Number(r.start.slice(5,7))+'月'
  if (type==='year') return r.start.slice(0,4)+'年'
  if (type==='day') return r.start.replaceAll('-','.')
  return r.start.replaceAll('-','.')+' – '+r.end.slice(r.start.slice(0,4)===r.end.slice(0,4)?5:0).replaceAll('-','.')
}
