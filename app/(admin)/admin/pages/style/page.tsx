import { redirect } from 'next/navigation';

// Site style lives in the page editor's Style panel now: a style change goes into the draft and
// reaches visitors with Publish, like everything else on the page. Old links land there.
export default function SiteStylePage() {
  redirect('/admin/pages/home?panel=style');
}
