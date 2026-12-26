export type OrderItem = {
  id: string | number;
  name: string;
  quantity: number;
  unitPrice: string;
  totalAfterDiscount?: string;
  finalSale?: boolean | null;
  personalization?: string;
};

export default function OrderItems({ items }: { items: OrderItem[] }) {
  return (
    <ul aria-label="Order items">
      {items.map(item => (
        <li key={item.id}>
          {item.quantity} &times; {item.name} &mdash; {item.unitPrice} each
          {item.totalAfterDiscount !== undefined && <> · paid {item.totalAfterDiscount} after the discount (refund this line for that)</>}
          {item.finalSale && ' · final sale'}
          {item.personalization && (
            <>
              <br />
              <strong>Print exactly:</strong> <code>{item.personalization}</code>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
