import { fireEvent,render,screen } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { HomepageHighlightsPage } from './HomepageHighlightsPage';
import { readHomepageHighlights,saveHomepageHighlights } from '@/lib/settings/homepage-highlights-api';
const auth=vi.hoisted(()=>({user:{userId:'staff',permissions:['settings.manage']},isRestoring:false}));
vi.mock('@/lib/auth/AuthProvider',()=>({useAuth:()=>auth}));
vi.mock('@/lib/settings/homepage-highlights-api',()=>({readHomepageHighlights:vi.fn(),saveHomepageHighlights:vi.fn()}));
vi.mock('./StorefrontAssetPicker',()=>({StorefrontAssetPicker:({label,onChange}:{label:string;onChange:(id:string)=>void})=><button onClick={()=>onChange('ready-image')}>{label}</button>}));
vi.mock('./HighlightVideoPicker',()=>({HighlightVideoPicker:()=> <div>video picker</div>}));
describe('homepage highlights admin',()=>{
 beforeEach(()=>{
  auth.user.permissions=['settings.manage'];vi.mocked(readHomepageHighlights).mockReset().mockResolvedValue({version:0,groups:[]});
  vi.mocked(saveHomepageHighlights).mockReset().mockImplementation(async body=>({version:1,groups:body.groups}));
 });
 it('creates a disabled group by default and saves only after required media and text',async()=>{
  render(<HomepageHighlightsPage/>);
  fireEvent.click(await screen.findByRole('button',{name:'افزودن هایلایت'}));
  expect(screen.getByRole('switch',{name:'فعال برای انتشار'})).not.toBeChecked();
  const save=screen.getByRole('button',{name:'ذخیره تنظیمات'});
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText('عنوان'),{target:{value:'آموزش'}});
  fireEvent.click(screen.getByRole('button',{name:'تصویر کاور'}));
  fireEvent.change(screen.getByLabelText('متن جایگزین'),{target:{value:'نصب ریل'}});
  fireEvent.click(screen.getByRole('button',{name:'تصویر اسلاید'}));
  expect(save).not.toBeDisabled();fireEvent.click(save);
  await screen.findByText(/تنظیمات ذخیره شد/);
  expect(saveHomepageHighlights).toHaveBeenCalledWith({expectedVersion:0,groups:[expect.objectContaining({title:'آموزش',enabled:false,coverMediaId:'ready-image',slides:[expect.objectContaining({mediaId:'ready-image',alt:'نصب ریل'})]})]},expect.stringMatching(/^homepage-highlights-/),expect.any(AbortSignal));
 });
 it('denies users without settings.manage',()=>{
  auth.user.permissions=[];render(<HomepageHighlightsPage/>);
  expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
  expect(readHomepageHighlights).not.toHaveBeenCalled();
 });
});
