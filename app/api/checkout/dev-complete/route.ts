import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { hasStripeKeys } from '@/lib/stripe';
import { sendOrderConfirmation, sendAdminOrderAlert } from '@/lib/email/send';
import { getOrderWithDetails, toConfirmationItems } from '@/lib/orders';
import type { ApiResponse } from '@/lib/types';


/**
 * Dev-mode fallback: simulates a successful Stripe payment for an order that's
 * still in `pending_payment`. Only callable outside production AND when
 * STRIPE_SECRET_KEY is unset; returns 404 in production.
 */
export async function POST(req: Request) {
  // Never reachable in production, regardless of Stripe configuration.
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'Not found' },
      { status: 404 }
    );
  }
  if (hasStripeKeys()) {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'Dev endpoint disabled when Stripe is configured.' },
      { status: 403 }
    );
  }

  const body = (await req.json()) as { orderId?: number };
  if (!body?.orderId || !Number.isFinite(body.orderId)) {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'orderId required' },
      { status: 400 }
    );
  }

  const db = getD1();
  const row = await db
    .prepare('SELECT status FROM orders WHERE id = ?')
    .bind(body.orderId)
    .first<{ status: string }>();

  if (!row) {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'Order not found' },
      { status: 404 }
    );
  }
  if (row.status !== 'pending_payment') {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: `Order already ${row.status}` },
      { status: 409 }
    );
  }

  // Flip status
  await db
    .prepare(
      `UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    )
    .bind(body.orderId)
    .run();

  // Fire notifications (fire-and-await; errors logged but not fatal)
  const details = await getOrderWithDetails(body.orderId);
  if (details && details.customer) {
    const itemsForEmail = toConfirmationItems(details.items);
    await sendOrderConfirmation({
      customer: { name: details.customer.name, email: details.customer.email },
      order: {
        id: details.order.id,
        totalAmount: details.order.totalAmount,
        shippingAddress: details.order.shippingAddress,
        createdAt: details.order.createdAt,
      },
      items: itemsForEmail,
    });
    await sendAdminOrderAlert({
      customer: {
        name: details.customer.name,
        email: details.customer.email,
        phone: details.customer.phone,
      },
      order: {
        id: details.order.id,
        totalAmount: details.order.totalAmount,
        shippingAddress: details.order.shippingAddress,
        createdAt: details.order.createdAt,
      },
      items: itemsForEmail,
    });
  }

  return NextResponse.json<ApiResponse<{ orderId: number }>>({
    success: true,
    data: { orderId: body.orderId },
  });
}
