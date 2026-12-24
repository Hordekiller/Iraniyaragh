import { fireEvent,render,screen,waitFor } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { HighlightVideoPicker } from './HighlightVideoPicker';
import { listHighlightVideos,startHighlightVideo,confirmHighlightVideo,archiveHighlightVideo } from '@/lib/settings/highlight-video-api';
import { uploadMediaObject } from '@/lib/catalog/media-api';
vi.mock('@/lib/settings/highlight-video-api',()=>({listHighlightVideos:vi.fn(),startHighlightVideo:vi.fn(),confirmHighlightVideo:vi.fn(),archiveHighlightVideo:vi.fn()}));
vi.mock('@/lib/catalog/media-api',()=>({uploadMediaObject:vi.fn()}));
describe('highlight video picker',()=>{
 beforeEach(()=>{vi.clearAllMocks();vi.mocked(listHighlightVideos).mockResolvedValue({enabled:true,items:[]});});
 it('does not offer upload while feature is disabled',async()=>{
  vi.mocked(listHighlightVideos).mockResolvedValue({enabled:false,items:[]});
  const {container}=render(<HighlightVideoPicker value={null} alt="نصب" disabled={false} onChange={vi.fn()}/>);
  expect(await screen.findByText('آپلود ویدیو در این محیط فعال نیست.')).toBeInTheDocument();
  expect(container.querySelector('label.Mui-disabled')).toBeInTheDocument();
  expect(startHighlightVideo).not.toHaveBeenCalled();
 });
 it('uploads then confirms and chooses media only after READY',async()=>{
  const ready={id:'video-1',state:'READY',version:3,altText:'نصب',failureCode:null,posterUrl:'/media/poster.jpg',durationMs:1000};
  vi.mocked(listHighlightVideos).mockImplementation(async(_signal,id)=>({enabled:true,items:id==='video-1'?[ready]:[]}));
  vi.mocked(startHighlightVideo).mockResolvedValue({mediaId:'video-1',uploadUrl:'https://upload.example.test',method:'PUT',requiredHeaders:{},expiresAt:'2026-12-23T12:00:00Z',version:1});
  vi.mocked(uploadMediaObject).mockImplementation(async(_intent,_file,onProgress)=>{onProgress?.(50);});
  vi.mocked(confirmHighlightVideo).mockResolvedValue({id:'video-1'} as never);
  const onChange=vi.fn();
  const {container}=render(<HighlightVideoPicker value={null} alt="نصب" disabled={false} onChange={onChange}/>);
  await waitFor(()=>expect(container.querySelector('label.Mui-disabled')).toBeNull());
  expect(onChange).not.toHaveBeenCalled();
  const file=new File(['fake-video'],'test.mp4',{type:'video/mp4'});
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[file]}});
  await waitFor(()=>expect(onChange).toHaveBeenCalledWith('video-1'));
  expect(startHighlightVideo).toHaveBeenCalledWith(file,'نصب');
  expect(confirmHighlightVideo).toHaveBeenCalledWith('video-1');
 });
 it('archives only the selected version, clears selection on success, and refreshes the library',async()=>{
  const ready={id:'video-1',state:'READY' as const,version:3,altText:'نصب',failureCode:null,posterUrl:'/media/poster.jpg',durationMs:1000};
  vi.mocked(listHighlightVideos).mockResolvedValue({enabled:true,items:[ready]});
  vi.mocked(archiveHighlightVideo).mockResolvedValue({data:{}} as never);
  const onChange=vi.fn();
  render(<HighlightVideoPicker value="video-1" alt="نصب" disabled={false} onChange={onChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'بایگانی ویدیو'}));
  await waitFor(()=>expect(onChange).toHaveBeenCalledWith(null));
  expect(archiveHighlightVideo).toHaveBeenCalledWith('video-1',3);
  await waitFor(()=>expect(listHighlightVideos).toHaveBeenCalledTimes(2));
 });
 it('retains selection after an archive conflict and allows the operator to refresh',async()=>{
  const ready={id:'video-1',state:'READY' as const,version:3,altText:'نصب',failureCode:null,posterUrl:'/media/poster.jpg',durationMs:1000};
  vi.mocked(listHighlightVideos).mockResolvedValue({enabled:true,items:[ready]});
  vi.mocked(archiveHighlightVideo).mockRejectedValue(new Error('referenced'));
  const onChange=vi.fn();
  render(<HighlightVideoPicker value="video-1" alt="نصب" disabled={false} onChange={onChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'بایگانی ویدیو'}));
  expect(await screen.findByText('ابتدا ارجاع‌های ویدیو را حذف و ذخیره کنید.')).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'تازه‌سازی'}));
  await waitFor(()=>expect(listHighlightVideos).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('ابتدا ارجاع‌های ویدیو را حذف و ذخیره کنید.')).not.toBeInTheDocument();
 });
 it('rejects a non-MP4 upload and reports a failed transfer without selecting the asset',async()=>{
  const onChange=vi.fn();
  const {container}=render(<HighlightVideoPicker value={null} alt="نصب" disabled={false} onChange={onChange}/>);
  await waitFor(()=>expect(container.querySelector('label.Mui-disabled')).toBeNull());
  const input=container.querySelector('input[type=file]')!;
  fireEvent.change(input,{target:{files:[new File(['video'],'test.mov',{type:'video/quicktime'})]}});
  expect(await screen.findByText('فقط MP4 معتبر تا ۲۰ مگابایت مجاز است.')).toBeInTheDocument();
  expect(startHighlightVideo).not.toHaveBeenCalled();
  vi.mocked(startHighlightVideo).mockRejectedValue(new Error('network'));
  fireEvent.change(input,{target:{files:[new File(['video'],'test.mp4',{type:'video/mp4'})]}});
  expect(await screen.findByText('ارسال یا تأیید ویدیو ناموفق بود. وضعیت کتابخانه را بررسی کنید.')).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  expect(confirmHighlightVideo).not.toHaveBeenCalled();
 });

 it('surfaces a processing failure and never selects a rejected video',async()=>{
  vi.mocked(listHighlightVideos).mockImplementation(async(_signal,id)=>({enabled:true,items:id==='rejected-video'?[{id:'rejected-video',state:'FAILED',version:3,altText:'نصب',failureCode:'UNSUPPORTED_CODEC',posterUrl:null,durationMs:null}]:[]}));
  vi.mocked(startHighlightVideo).mockResolvedValue({mediaId:'rejected-video',uploadUrl:'https://upload.example.test',method:'PUT',requiredHeaders:{},expiresAt:'2026-12-23T12:00:00Z',version:1});
  vi.mocked(uploadMediaObject).mockResolvedValue(undefined);
  vi.mocked(confirmHighlightVideo).mockResolvedValue({id:'rejected-video'} as never);
  const onChange=vi.fn();
  const {container}=render(<HighlightVideoPicker value={null} alt="نصب" disabled={false} onChange={onChange}/>);
  await waitFor(()=>expect(container.querySelector('label.Mui-disabled')).toBeNull());
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[new File(['video'],'test.mp4',{type:'video/mp4'})]}});
  expect(await screen.findByText('پردازش ویدیو ناموفق بود: UNSUPPORTED_CODEC')).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  await waitFor(()=>expect(container.querySelector('label.Mui-disabled')).toBeNull());
 });

 it('locks the editor during processing and lets the operator cancel automatic selection',async()=>{
  const old={id:'old',state:'READY',version:1,altText:'قدیمی',failureCode:null,posterUrl:'/media/old.jpg',durationMs:1000};
  const pending={...old,id:'new',state:'PROCESSING',posterUrl:null};
  vi.mocked(listHighlightVideos).mockResolvedValue({enabled:true,items:[old,pending]});
  vi.mocked(startHighlightVideo).mockResolvedValue({mediaId:'new',uploadUrl:'https://upload.example.test',method:'PUT',requiredHeaders:{},expiresAt:'2026-12-23T12:00:00Z',version:1});
  vi.mocked(uploadMediaObject).mockResolvedValue(undefined);
  vi.mocked(confirmHighlightVideo).mockResolvedValue({id:'new'} as never);
  const onChange=vi.fn(),onWorkChange=vi.fn();
  const {container}=render(<HighlightVideoPicker value="old" alt="نصب" disabled={false} onChange={onChange} onWorkChange={onWorkChange}/>);
  await waitFor(()=>expect(container.querySelector('label.Mui-disabled')).toBeNull());
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[new File(['video'],'test.mp4',{type:'video/mp4'})]}});
  const cancel=await screen.findByRole('button',{name:'لغو انتخاب خودکار'});
  expect(onWorkChange).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('combobox',{name:'انتخاب ویدیو'})).toHaveAttribute('aria-disabled','true');
  expect(screen.getByRole('button',{name:'بایگانی ویدیو'})).toBeDisabled();
  fireEvent.click(cancel);await waitFor(()=>expect(onWorkChange).toHaveBeenLastCalledWith(false));
  expect(onChange).not.toHaveBeenCalled();
 });

});
