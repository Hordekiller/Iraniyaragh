'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, FormControlLabel, MenuItem, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import type { HighlightGroupInput, HighlightSlideInput, HomepageHighlightsAdminConfig } from '@iranyaragh/contracts';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { ApiClientError } from '@/lib/api/client';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { readHomepageHighlights, saveHomepageHighlights } from '@/lib/settings/homepage-highlights-api';
import { HighlightVideoPicker } from './HighlightVideoPicker';
import { StorefrontAssetPicker } from './StorefrontAssetPicker';
const newSlide = ():HighlightSlideInput => ({id:randomUuid(),mediaId:'',kind:'IMAGE',alt:'',caption:null,href:null,ctaLabel:null});
const newGroup = ():HighlightGroupInput => ({id:randomUuid(),title:'',coverMediaId:'',enabled:false,publishAt:null,unpublishAt:null,slides:[newSlide()]});
const local = (s:string|null) => s ? new Date(new Date(s).getTime()-new Date(s).getTimezoneOffset()*60000).toISOString().slice(0,16) : '';
const utc = (s:string) => s ? new Date(s).toISOString() : null;
const reorder = <T,>(rows:T[],index:number,delta:number):T[] => {
  if(index+delta<0 || index+delta>=rows.length) return rows;
  const copy=[...rows]; [copy[index],copy[index+delta]]=[copy[index+delta]!,copy[index]!]; return copy;
};
export function HomepageHighlightsPage() {
  const {user,isRestoring}=useAuth();
  if(isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if(!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <HighlightsEditor key={user?.userId}/>;
}

function HighlightsEditor() {
  const [config,setConfig]=useState<HomepageHighlightsAdminConfig|null>(null);
  const [groupId,setGroupId]=useState('');
  const [slideId,setSlideId]=useState('');
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const [mediaWork,setMediaWork]=useState<Record<string,boolean>>({});
  const reportWork=(id:string,active:boolean)=>setMediaWork(current=>current[id]===active?current:{...current,[id]:active});
  const mediaBusy=Object.values(mediaWork).some(Boolean);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const retry=useRef<{key:string;body:string}|null>(null);
  const life=useRef<AbortController|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    life.current=controller;
    readHomepageHighlights(controller.signal).then(value=>{
      if(!controller.signal.aborted){setConfig(value);setError('');retry.current=null;}
    },()=>{if(!controller.signal.aborted)setError('دریافت تنظیمات ناموفق بود.');});
    return ()=>controller.abort();
  },[attempt]);
  const groups=config?.groups ?? [];
  const group=groups.find(g=>g.id===groupId);
  const slide=group?.slides.find(s=>s.id===slideId);
  const edit=(next:(current:HighlightGroupInput[])=>HighlightGroupInput[])=>{if(saving.current)return;setConfig(c=>c?{...c,groups:next(c.groups)}:c);retry.current=null;setNotice('');setError('');};
  const patch=(change:Partial<HighlightGroupInput>)=>edit(current=>current.map(g=>g.id===groupId?{...g,...change}:g));
  const patchSlide=(change:Partial<HighlightSlideInput>)=>edit(current=>current.map(g=>g.id===groupId?{...g,slides:g.slides.map(s=>s.id===slideId?{...s,...change}:s)}:g));
  async function save(){
    if(!config || saving.current || mediaBusy || !life.current) return;
    saving.current=true;
    const controller=life.current;
    const body={expectedVersion:config.version,groups};
    const serialized=JSON.stringify(body);
    if(retry.current?.body!==serialized) retry.current={key:'homepage-highlights-'+randomUuid(),body:serialized};
    setBusy(true);setError('');setNotice('');
    try{
      const value=await saveHomepageHighlights(body,retry.current.key,controller.signal);
      if(!controller.signal.aborted){setConfig(value);retry.current=null;setNotice('تنظیمات ذخیره شد. فقط هایلایت‌های فعال در بازه انتشار نمایش داده می‌شوند.');}
    }catch(error){if(!controller.signal.aborted)setError(error instanceof ApiClientError&&error.code==='STALE_VERSION'?'نسخه تغییر کرده است؛ ابتدا بارگذاری مجدد کنید.': error instanceof ApiClientError&&error.code==='AUTH_REAUTHENTICATION_REQUIRED'?'برای ذخیره، احراز هویت دومرحله‌ای تازه لازم است.':'ذخیره تأیید نشد. رسانه و فیلدهای الزامی را بررسی کنید.');}
    finally{saving.current=false;if(!controller.signal.aborted)setBusy(false);}
  }
  const valid=groups.every(g=>g.title.trim()&&g.coverMediaId&&(!g.publishAt||!g.unpublishAt||Date.parse(g.publishAt)<Date.parse(g.unpublishAt))&&g.slides.length&&g.slides.every(s=>s.alt.trim()&&s.mediaId&&Boolean(s.href)===Boolean(s.ctaLabel?.trim())&&(!s.href||/^\/(?:products|categories|blog)\/[a-zA-Z0-9_-]{1,180}$/u.test(s.href))));
  return <Stack gap={2}>
    <Typography variant="h5" fontWeight={800}>استوری و هایلایت فروشگاه</Typography>
    <Alert severity="info">گروه جدید پیش‌نویس و خاموش است. تصاویر و ویدیوها پس از بررسی امنیتی و پردازش قابل انتخاب هستند.</Alert>
    {error&&<Alert severity="error">{error}</Alert>}
    {notice&&<Alert severity="success">{notice}</Alert>}
    {!config ? <Button onClick={()=>setAttempt(n=>n+1)}>دریافت دوباره</Button> : <>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button variant="contained" disabled={busy||groups.length>=12} onClick={()=>{const g=newGroup();edit(current=>[...current,g]);setGroupId(g.id);setSlideId(g.slides[0]!.id);}}>افزودن هایلایت</Button>
        <Button variant="outlined" disabled={busy||mediaBusy||!valid} onClick={()=>void save()}>ذخیره تنظیمات</Button>
        <Button disabled={busy} onClick={()=>{setConfig(null);setAttempt(n=>n+1);setNotice('');}}>بارگذاری مجدد</Button>
      </Stack>
      {mediaBusy&&<Alert severity="info">تا پایان انتخاب رسانه یا لغو انتخاب خودکار، ذخیره غیرفعال است.</Alert>}
      {groups.length>0&&<TextField select label="انتخاب هایلایت" value={group?.id??''} disabled={busy} onChange={e=>{setGroupId(e.target.value);setSlideId('');}}>
        {groups.map(g=><MenuItem key={g.id} value={g.id}>{g.title||'بدون عنوان'}</MenuItem>)}
      </TextField>}
      {group&&<Paper sx={{p:2}}><Stack gap={2}>
        <TextField label="عنوان" inputProps={{maxLength:40}} value={group.title} disabled={busy} onChange={e=>patch({title:e.target.value})}/>
        <FormControlLabel label="فعال برای انتشار" control={<Switch checked={group.enabled} disabled={busy} onChange={e=>patch({enabled:e.target.checked})}/>}/>
        <TextField label="زمان شروع (اختیاری)" type="datetime-local" value={local(group.publishAt)} disabled={busy} onChange={e=>patch({publishAt:utc(e.target.value)})} slotProps={{inputLabel:{shrink:true}}}/>
        <TextField label="پایان انتشار (اختیاری)" type="datetime-local" value={local(group.unpublishAt)} disabled={busy} onChange={e=>patch({unpublishAt:utc(e.target.value)})} slotProps={{inputLabel:{shrink:true}}}/>
        <StorefrontAssetPicker key={group.id} label="تصویر کاور" alt={group.title} value={group.coverMediaId||null} disabled={busy} onWorkChange={active=>reportWork('cover:'+group.id,active)} onChange={id=>patch({coverMediaId:id??''})}/>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button disabled={busy} onClick={()=>edit(current=>reorder(current,current.findIndex(g=>g.id===groupId),-1))}>یک مرحله جلو</Button>
          <Button disabled={busy} onClick={()=>edit(current=>reorder(current,current.findIndex(g=>g.id===groupId),1))}>یک مرحله عقب</Button>
          <Button color="error" disabled={busy} onClick={()=>{edit(current=>current.filter(g=>g.id!==groupId));setGroupId('');setSlideId('');}}>حذف گروه از تنظیمات</Button>
        </Stack>
        <Typography fontWeight={700}>اسلایدها</Typography>
        <TextField select label="انتخاب اسلاید" value={slide?.id??''} disabled={busy} onChange={e=>setSlideId(e.target.value)}>
          {group.slides.map((s,i)=><MenuItem key={s.id} value={s.id}>{i+1}. {s.alt||'بدون عنوان'}</MenuItem>)}
        </TextField>
        <Button disabled={busy||group.slides.length>=8} onClick={()=>{const s=newSlide();patch({slides:[...group.slides,s]});setSlideId(s.id);}}>افزودن اسلاید</Button>
        {slide&&<Stack gap={2}>
          <TextField label="متن جایگزین" inputProps={{maxLength:200}} value={slide.alt} disabled={busy} onChange={e=>patchSlide({alt:e.target.value})}/>
          <TextField select label="نوع رسانه" value={slide.kind} disabled={busy} onChange={e=>patchSlide({kind:e.target.value as HighlightSlideInput['kind'],mediaId:''})}><MenuItem value="IMAGE">تصویر</MenuItem><MenuItem value="VIDEO">ویدیو</MenuItem></TextField>
          {slide.kind==='IMAGE'?<StorefrontAssetPicker key={slide.id} label="تصویر اسلاید" alt={slide.alt} value={slide.mediaId||null} disabled={busy} onWorkChange={active=>reportWork('slide:'+slide.id,active)} onChange={id=>patchSlide({mediaId:id??''})}/>:<HighlightVideoPicker key={slide.id} alt={slide.alt} value={slide.mediaId||null} disabled={busy} onWorkChange={active=>reportWork('slide:'+slide.id,active)} onChange={id=>patchSlide({mediaId:id??''})}/>}
          <TextField label="توضیح کوتاه" inputProps={{maxLength:300}} value={slide.caption??''} disabled={busy} onChange={e=>patchSlide({caption:e.target.value||null})}/>
          <TextField label="مسیر داخلی محصول، دسته یا مقاله" inputProps={{maxLength:300}} value={slide.href??''} disabled={busy} onChange={e=>patchSlide({href:e.target.value||null})}/>
          <TextField label="متن دکمه" inputProps={{maxLength:40}} value={slide.ctaLabel??''} disabled={busy} onChange={e=>patchSlide({ctaLabel:e.target.value||null})}/>
          <Stack direction="row" gap={1}>
            <Button disabled={busy} onClick={()=>patch({slides:reorder(group.slides,group.slides.indexOf(slide),-1)})}>قبلی</Button>
            <Button disabled={busy} onClick={()=>patch({slides:reorder(group.slides,group.slides.indexOf(slide),1)})}>بعدی</Button>
            <Button color="error" disabled={busy||group.slides.length<=1} onClick={()=>{patch({slides:group.slides.filter(s=>s.id!==slideId)});setSlideId('');}}>حذف اسلاید</Button>
          </Stack>
        </Stack>}
      </Stack></Paper>}
    </>}
  </Stack>;
}
