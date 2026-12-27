import { createContext,useContext,useState } from 'react'
import type { Draft, Entry, Filter, Interval, Pending, State } from '../shared/model.ts'
import type { Row } from '../shared/report.ts'
import type { Snapshot } from './client.ts'
export type Page='home'|'entries'|'analysis'|'requests'|'settings'|'sync'
export type EditMode={type:'form'; edit?:Entry; refund?:Entry; pending?:Pending; initial?:Draft}
export type Modal=EditMode|{type:'detail';id:string}|{type:'switch'}|{type:'simulator'}|{type:'install'}|{type:'about'}|{type:'filters'}|{type:'proposal';id:string}
export type Route={page:Page;section?:'accounts'|'backup'; filter:Filter; interval:Interval; focusDate?:string; drill?:boolean;origin?:Page;top?:number;returnIndex?:number}
export type Context={
  s:State
  status:Snapshot
  today:string
  route:Route
  rows:Row[]
  filtered:Row[]
  go:(p:Page|'accounts'|'backup',f?:Filter,type?:Interval,drill?:boolean)=>void
  drill:(f:Partial<Filter>,type?:Interval)=>void
  chooseDate:(t?:Interval)=>void
  dateChoice?:Interval
  update:(f:Partial<Filter>,type?:Interval,focus?:string)=>void
  back:()=>void
  show:(modal?:Modal)=>void
  pending: number
  hidden:boolean
  toggleHidden:()=>void
}
export const AppContext=createContext<Context|null>(null)
export function useApp(){return useContext(AppContext)!}
// Keep navigation choices with their history entry. No transaction data is persisted here.
export function useSelection<T>(key:string, initial:T) {
  const {s,route}=useApp()
  const [value,set]=useState<T>(()=>history.state?.book===s.book.id&&history.state.route?.page===route.page?
    history.state.selection?.[key]??initial:initial)
  function change(next:T){
    const current=history.state
    const selection=current?.book===s.book.id?current.selection:{}
    history.replaceState({book:s.book.id,route,selection:{...selection,[key]:next}},'')
    set(()=>next)
  }
  return [value,change] as const
}
