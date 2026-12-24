import {render, screen} from '@testing-library/react';
import {it, expect, vi} from 'vitest';
import HomepageHighlightsRoute from './page';
vi.mock('@/components/settings/HomepageHighlightsPage',()=>({
  HomepageHighlightsPage:()=> <h1>استوری و هایلایت فروشگاه</h1>,
}));
it('mounts the homepage highlights editor at the settings route',()=>{
  render(<HomepageHighlightsRoute/>);
  expect(screen.getByRole('heading',{name:'استوری و هایلایت فروشگاه'})).toBeInTheDocument();
});
