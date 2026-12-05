import { redirect } from 'next/navigation';

// The maker page is edited in the page builder now (Admin → Pages → The maker).
export default function MakerPageAdmin() {
  redirect('/admin/pages/maker');
}
