import { fireEvent,render,screen,waitFor } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { HighlightVideoPicker } from './HighlightVideoPicker';
import { listHighlightVideos,startHighlightVideo,confirmHighlightVideo } from '@/lib/settings/highlight-video-api';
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
  vi.mocked(uploadMediaObject).mockResolvedValue(undefined);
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
});
