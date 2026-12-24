'use client';
import { useEffect,useRef,useState } from 'react';
import { Alert,Box,Button,MenuItem,Stack,TextField } from '@mui/material';
import type { HighlightVideoAsset } from '@iranyaragh/contracts';
import { archiveHighlightVideo,confirmHighlightVideo,listHighlightVideos,startHighlightVideo } from '@/lib/settings/highlight-video-api';
import { uploadMediaObject } from '@/lib/catalog/media-api';
export function HighlightVideoPicker({value,alt,disabled,onChange,onWorkChange}:{value:string|null;alt:string;disabled:boolean;onChange:(id:string|null)=>void;onWorkChange?:(busy:boolean)=>void}){
 const [items,setItems]=useState<HighlightVideoAsset[]>([]);
 const [enabled,setEnabled]=useState(false);
 const [busy,setBusy]=useState(false);
 const [pending,setPending]=useState<string|null>(null);
 const [attempt,setAttempt]=useState(0);
 const [status,setStatus]=useState('');
 const [error,setError]=useState('');
 const alive=useRef(false);const change=useRef(onChange);change.current=onChange;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const work=useRef(onWorkChange);work.current=onWorkChange;
 useEffect(()=>{work.current?.(busy||Boolean(pending));return()=>work.current?.(false);},[busy,pending]);
 useEffect(()=>{
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;let polls=0;
  async function refresh(){
   try{
    const data=await listHighlightVideos(controller.signal,pending??value);
    if(controller.signal.aborted)return;
    setEnabled(data.enabled);setItems(data.items);
    if(pending){
     const row=data.items.find(r=>r.id===pending);
     if(row?.state==='READY'){change.current(row.id);setPending(null);setStatus('ویدیو آماده است.');}
     else if(row?.state==='FAILED'){setPending(null);setError('پردازش ویدیو ناموفق بود: '+(row.failureCode??'خطای نامشخص'));setStatus('');}
     else if(++polls<45)timer=setTimeout(()=>void refresh(),2000);
     else setStatus('پردازش هنوز تمام نشده؛ تازه‌سازی کنید.');
    }
   }catch{if(!controller.signal.aborted)setError('دریافت ویدیوها ناموفق بود.');}
  }
  void refresh();return()=>{controller.abort();clearTimeout(timer);};
 },[attempt,pending,value]);
 async function upload(file:File){
  if(!enabled||disabled||busy||Boolean(pending)||!alt.trim()||file.type!=='video/mp4'||file.size<1||file.size>20*1024*1024){setError('فقط MP4 معتبر تا ۲۰ مگابایت مجاز است.');return;}
  setBusy(true);setError('');setStatus('در حال ارسال ویدیو…');
  try{
   const intent=await startHighlightVideo(file,alt.trim());
   await uploadMediaObject(intent,file,p=>{if(alive.current)setStatus('ارسال: '+p+'٪');});
   await confirmHighlightVideo(intent.mediaId);
   if(alive.current){setPending(intent.mediaId);setStatus('در حال بررسی امنیتی و پردازش…');}
  }catch{if(alive.current){setError('ارسال یا تأیید ویدیو ناموفق بود. وضعیت کتابخانه را بررسی کنید.');setStatus('');}}
  finally{if(alive.current)setBusy(false);}
 }
 const selected=items.find(i=>i.id===value);
 return <Stack gap={1}>
  {!enabled&&<Alert severity="info">آپلود ویدیو در این محیط فعال نیست.</Alert>}
  {error&&<Alert severity="error">{error}</Alert>}
  <TextField select label="انتخاب ویدیو" value={value??''} disabled={disabled||busy||Boolean(pending)||!enabled} onChange={e=>change.current(e.target.value||null)}>
   <MenuItem value="">بدون ویدیو</MenuItem>
   {value&&!selected&&<MenuItem value={value}>ویدیو انتخاب‌شده</MenuItem>}
   {items.filter(i=>i.state==='READY').map(i=><MenuItem key={i.id} value={i.id}>{i.altText??i.id}</MenuItem>)}
  </TextField>
  {selected?.posterUrl&&<Box component="img" src={selected.posterUrl} alt={alt} sx={{width:180,maxWidth:'100%',borderRadius:2}}/>}
  <Stack direction="row" gap={1} flexWrap="wrap">
   <Button component="label" disabled={disabled||busy||Boolean(pending)||!enabled||!alt.trim()}>آپلود MP4<input type="file" hidden accept="video/mp4" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file);}}/></Button>
   <Button disabled={disabled||busy} onClick={()=>{setError('');setAttempt(n=>n+1);}}>تازه‌سازی</Button>
   {pending&&<Button disabled={disabled||busy} onClick={()=>{setPending(null);setStatus('انتخاب خودکار لغو شد؛ پردازش در کتابخانه ادامه دارد.');}}>لغو انتخاب خودکار</Button>}
   {selected&&<Button color="error" disabled={disabled||busy||Boolean(pending)} onClick={async()=>{setBusy(true);try{await archiveHighlightVideo(selected.id,selected.version);if(alive.current){change.current(null);setAttempt(n=>n+1);}}catch{setError('ابتدا ارجاع‌های ویدیو را حذف و ذخیره کنید.');}finally{setBusy(false);}}}>بایگانی ویدیو</Button>}
  </Stack>
  <small>MP4 با H.264، حداکثر ۳۰ ثانیه / ۲۰ مگابایت. صدای AAC اختیاری.</small>
  {status&&<small role="status">{status}</small>}
 </Stack>;
}
