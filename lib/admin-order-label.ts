import { adminStatusLabel } from '@/lib/order-labels';

export function orderLabel(status: string, pickup = false): string {
  if (status === 'processing') return 'Getting ready';
  if (status === 'pending_payment') return 'Waiting for payment';
  return adminStatusLabel(status, pickup);
}
