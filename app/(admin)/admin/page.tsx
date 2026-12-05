import { redirect } from 'next/navigation';

// The admin layout checks the session; the admin home is the pieces list.
export default function AdminRootPage() {
  redirect('/admin/pieces');
}
