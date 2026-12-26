import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { renderWebStory } from '../../apps/web/src/server/web-story.ts'

const path=process.argv[2]
assert(path,'Official AMP validator path required')
const code=readFileSync(path)
const expected=process.env.AMP_VALIDATOR_SHA256
assert.match(expected??'',/^[a-f0-9]{64}$/)
assert.equal(createHash('sha256').update(code).digest('hex'),expected)
const context=vm.createContext({console,WebAssembly,TextDecoder,TextEncoder,setTimeout,clearTimeout})
vm.runInContext(code.toString('utf8'),context,{timeout:10000})
await context.amp.validator.init()
const origin='https://shop.example'
const photo=origin+'/media/products/fixture/photo.jpg'
const video=origin+'/media/products/fixture/clip.mp4'
const poster=origin+'/media/products/fixture/poster.jpg'
const page=(id,caption)=>({id,caption,alt:'تصویر آموزشی '+id,kind:'IMAGE',url:photo,width:750,height:1000})
const group={id:'story-fixture',title:'اندازه گیری ریل کشو',coverUrl:photo,slides:[],webStory:{description:'سه نکته برای اندازه گیری پیش از خرید',poster:{url:photo,width:750,height:1000},pages:[page('one','نکته نخست: طول ریل فعلی را اندازه بگیرید.'),page('two','نکته دوم: فضای کشو و بدنه را بررسی کنید.'),{...page('three','نکته سوم: دستور سازنده را تطبیق دهید.'),href:'/categories/drawer-slides',ctaLabel:'راهنمای تکمیلی'}]}}
for(const [name,story] of [['photo',group],['silent video',{...group,webStory:{...group.webStory,pages:[group.webStory.pages[0],{...group.webStory.pages[1],kind:'VIDEO',url:video,posterUrl:poster},group.webStory.pages[2]]}}]]){
  const html=renderWebStory(story,origin,true,'ایرانی یراق')
  const result=context.amp.validator.validateString(html,'AMP')
  if(result.status!=='PASS')console.log(name,JSON.stringify(result.errors))
  assert.equal(result.status,'PASS',`Official AMP validator rejected ${name} story`)
  console.log('AMP validator PASS:',name)
}
