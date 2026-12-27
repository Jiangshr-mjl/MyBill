import { addMonths, period, today } from '../shared/model.ts'
import type { Complete } from '../shared/model.ts'

// Each entry is fictional. The example months mirror the acceptance fixtures.
export function examples(now:number) {
  const anchors=today('Asia/Shanghai',now)
  const rows: Complete[]=[]
  for(let offset=-13;offset<=0;offset++) {
    const month=period('month',addMonths(anchors,offset))
    const cap=Number((offset===0?anchors:month.end).slice(8))
    function add(day:number, title:string, category:string, amount:number, account:string|null='card', tags:string[]=[],note=''){
      day=Math.max(1, Math.min(day,cap))
      const date=month.start.slice(0,8)+String(day).padStart(2,'0')
      const id='sample-'+(rows.length+1)
      const stamp=Date.parse(date+'T02:00:00Z')+rows.length*500
      rows.push({id,version:1,source:'sample',created:stamp,updated:stamp,deleted:null,kind:category==='salary'||category==='bonus'?'income':'expense',title,category,cents:Math.round(amount*100),account,tags,note,date})
      return id
    }
    if(offset===-1||offset===-2){
      const more=offset===-1
      add(1,'月租','rent',3600)
      add(5,'工资到账','salary',8000)
      add(7,'专业书籍','book',100,'wechat')
      if(more)add(8,'线上课程','course',300)
      add(9,'超市采购','grocery',more?340:260,'credit')
      add(10,'通勤','metro',more?84:64,'alipay')
      add(12,'出差午饭','meal',28,'card',['trip'],'虚构备注，仅供本人查看')
      add(12,'去车站','taxi',16,'wechat',['trip'])
      add(13,'下班后点餐','takeout',32,'alipay')
      continue
    }
    const factor=offset===0?1:(1+Math.sin(offset*12)*0.19)
    add(1,'房租','rent',2200)
    add(2,'地铁充值','metro',100,'alipay',['work'])
    add(3,'日用品补货','daily',138.5*factor,'credit',['family'])
    add(4,'超市采购','grocery',236.6*factor,'card',['family'])
    add(5,'工资到账','salary',12800+offset*50)
    add(6,'城际高铁','train',194,'alipay',['trip'])
    add(7,'周末聚餐','meal',328*factor,'wechat',['weekend'])
    add(8,'水电费','bill',168.8,'card',['family'])
    add(10,'运动鞋','clothes',488*factor,'credit')
    add(11,'朋友聚餐','meal',268.5,'alipay')
    add(12,'出差午饭','meal',28,'card',['trip'],'这条虚构备注不会出现在普通搜索中')
    add(12,'去车站','taxi',16,'wechat',['trip'])
    add(13,'外卖晚餐','takeout',32,'alipay')
    add(14,'通勤打车','taxi',48,'wechat',['work'])
    add(15,'健身月卡','sport',300*factor,'card')
    add(16,'本月奖金','bonus',1200,'card')
    add(17,'生鲜采购','grocery',148.8,'alipay')
    add(18,'电影票','film',98.5,'alipay',['weekend'])
    add(20,'网上购物','daily',268.4*factor,'credit')
    add(21,'晚餐','meal',88,'wechat')
    add(22,'地铁出行','metro',6,'alipay',['work'])
    add(cap-2,'新书两本','book',89.8,'wechat')
    add(cap-2,'打车回家','taxi',32.5,'alipay')
    add(cap-1,'超市购物','grocery',136.8,'credit',['family'])
    add(cap-1,'地铁通勤','metro',4,'alipay',['work'])
    add(cap,'拿铁咖啡','drink',22,'wechat')
    add(cap,'工作午餐','meal',36.5,'alipay',['work'])
  }
  return rows
}
