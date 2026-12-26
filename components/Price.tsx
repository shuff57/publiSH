// A product's price as shoppers see it, with its crossed-out "was" price when there is one (lib/was-price.ts). A line
// through words is not read out, so a screen reader is told which price is which.
import { wasPriceFor } from '@/lib/was-price';

export default function Price({ piece, extra = 0, format }: { piece: { price: number; wasPrice?: number | null }; /** What the chosen options add. */ extra?: number; format: (n: number) => string }) {
  const now = format(Math.round((piece.price + extra) * 100) / 100);
  const was = wasPriceFor(piece, extra);
  if (was === null) return <>{now}</>;
  return (
    // One element, so a row that spaces out its parts keeps the two prices together.
    <span>
      <span className="sr-only">Now </span>
      {now}{' '}
      <s className="was-price">
        <span className="sr-only">Was </span>
        {format(was)}
      </s>
    </span>
  );
}
