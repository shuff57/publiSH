// The broker reconstructs Stripe requests from this finite contract. No shop-provided headers or Stripe account.
const ID = '[A-Za-z0-9]+';
const product = new RegExp(`^/products(?:/prod_${ID})?$`);
const price = new RegExp(`^/prices(?:/price_${ID})?$`);
export const paymentPath = new RegExp(`^/payment_intents/pi_${ID}(?:/cancel)?$`);
export const feePath = new RegExp(`^/application_fees/(fee_${ID})(/refunds)?$`);
export const MAX_CHARGE = 99_999_999;

const oneOf = (...names: string[]) => (key: string) => names.includes(key);
const metadata = /^metadata\[[A-Za-z0-9_]{1,40}\]$/;
const intentKeys = /^(amount|currency|receipt_email|description|automatic_payment_methods\[enabled\]|publish_basis|publish_kind|metadata\[(orderId|customerId|discountCode|bookingId|classPassId|giftPurchaseId|attempt)\]|shipping\[(name|phone)\]|shipping\[address\]\[(line1|line2|city|state|postal_code|country)\])$/;
const taxLine = /^(line_items\[\d{1,3}\]\[(amount|reference|tax_code|tax_behavior)\]|customer_details\[address\]\[(line1|line2|city|state|postal_code|country)\]|customer_details\[address_source\]|shipping_cost\[(amount|tax_code)\]|currency)$/;
export function cents(value: string | null, minimum = 1): number | null {
  return value && /^\d{1,8}$/.test(value) && Number(value) >= minimum && Number(value) <= MAX_CHARGE ? Number(value) : null;
}

export function stripeShopOperation(method: unknown, path: unknown, body: unknown) {
  if ((method !== 'GET' && method !== 'POST') || typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') ||
    path.length > 200 || !/^[A-Za-z0-9_/?=&\[\]%-]+$/.test(path) || (body !== undefined && typeof body !== 'string')) return null;
  const url = new URL(`https://api.stripe.com/v1${path}`);
  const endpoint = url.pathname.slice(3);
  if (path.split('?')[0] !== endpoint) return null;
  const form = new URLSearchParams(body ?? '');
  const isIntent = method === 'POST' && endpoint === '/payment_intents';
  const fee = endpoint.match(feePath);
  if (method === 'GET') {
    const query = url.searchParams;
    const q = [...query.keys()];
    const valid =
      (paymentPath.test(endpoint) && !endpoint.endsWith('/cancel') &&
        (!q.length || (q.length === 1 && query.get('expand[]') === 'latest_charge'))) ||
      (endpoint === '/refunds' && q.length === 2 && query.get('limit') === '100' && /^pi_[A-Za-z0-9]+$/.test(query.get('payment_intent') ?? '')) ||
      (fee && (fee[2] ? q.length === 1 && query.get('limit') === '100' : !q.length)) ||
      (endpoint === '/tax/settings' && !q.length) ||
      (endpoint === '/tax/registrations' && q.length === 2 && query.get('status') === 'active' && query.get('limit') === '10');
    return valid && form.size === 0 ? { url, endpoint, form, isIntent, fee } : null;
  }
  if (url.search) return null;
  let allow: (key: string) => boolean;
  if (isIntent) allow = (key) => intentKeys.test(key);
  else if (paymentPath.test(endpoint) && endpoint.endsWith('/cancel')) allow = () => false;
  else if (endpoint === '/refunds') allow = (key) => key === 'payment_intent' || key === 'amount' || metadata.test(key);
  else if (fee?.[2]) allow = (key) => key === 'amount' || metadata.test(key);
  else if (endpoint === '/tax/calculations') allow = (key) => taxLine.test(key);
  else if (endpoint === '/tax/transactions/create_from_calculation') allow = (key) => key === 'calculation' || key === 'reference' || metadata.test(key);
  else if (endpoint === '/tax/transactions/create_reversal') allow = oneOf('original_transaction', 'reference', 'mode', 'flat_amount');
  else if (product.test(endpoint)) allow = (key) => /^(name|description|active|images(?:\[\d?\])?)$/.test(key);
  else if (price.test(endpoint)) allow = endpoint === '/prices' ? oneOf('product', 'unit_amount', 'currency') : oneOf('active');
  else return null;
  for (const [key, value] of form) {
    if (!allow(key) || value.length > 1000 || (key !== 'images[]' && form.getAll(key).length !== 1)) return null;
    if (/(^amount$|\[amount\]$|^unit_amount$)/.test(key) && cents(value, key === 'shipping_cost[amount]' || key === 'unit_amount' ? 0 : 1) === null) return null;
  }
  if (endpoint === '/refunds' && (!/^pi_[A-Za-z0-9]+$/.test(form.get('payment_intent') ?? '') || cents(form.get('amount')) === null)) return null;
  if (form.has('flat_amount')) {
    const flat = form.get('flat_amount') ?? '';
    if (!flat.startsWith('-') || !cents(flat.slice(1))) return null;
  }
  if (form.has('currency') && form.get('currency') !== 'usd') return null;
  return { url, endpoint, form, isIntent, fee };
}
