import CustomForm from '@/components/admin-ui/CustomForm';
import { DEFAULT_EXPIRY_DAYS } from '@/lib/private-listings';

export const metadata = { title: 'New private listing' };

export default function NewCustomPage() {
  return <CustomForm defaultDays={DEFAULT_EXPIRY_DAYS} />;
}
