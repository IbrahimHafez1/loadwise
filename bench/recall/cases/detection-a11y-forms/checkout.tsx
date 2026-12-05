// Checkout form. Positives leave a field with only a placeholder, a label that is not tied to it, or a label that
// points at another id; negatives wrap the control in a label, point htmlFor at its id, or name it with ARIA.
import { TextField } from './text-field';

export function CheckoutForm({ register }: { register: (name: string) => Record<string, unknown> }) {
  return (
    <form action="/checkout" method="post">
      <label htmlFor="email">Email</label>
      <input id="email" type="email" autoComplete="email" /> {/* clean: a11y-missing-form-label */}
      <label>
        Full name
        <input type="text" autoComplete="name" /> {/* clean: a11y-missing-form-label */}
      </label>
      <label htmlFor="phone">Phone</label>
      <input id="telephone" type="tel" autoComplete="tel" /> {/* expect: a11y-missing-form-label */}
      <span>Coupon</span>
      <input type="text" placeholder="Coupon code" /> {/* expect: a11y-missing-form-label */}
      {/* expect-next: a11y-missing-form-label */}
      <select name="country">
        <option value="eg">Egypt</option>
        <option value="sa">Saudi Arabia</option>
      </select>
      {/* clean-next: a11y-missing-form-label */}
      <select name="currency" aria-label="Currency">
        <option value="egp">EGP</option>
      </select>
      <textarea name="notes" placeholder="Delivery notes" /> {/* expect: a11y-missing-form-label */}
      <h3 id="gift-heading">Gift message</h3>
      <textarea name="gift" aria-labelledby="gift-heading" /> {/* clean: a11y-missing-form-label */}
      <input type="hidden" name="cartId" value="c-1" /> {/* clean: a11y-missing-form-label */}
      <input type="checkbox" name="terms" /> {/* expect: a11y-missing-form-label */}
      <label>
        <input type="checkbox" name="newsletter" /> Send me offers {/* clean: a11y-missing-form-label */}
      </label>
      <input type="search" title="Search orders" /> {/* clean: a11y-missing-form-label */}
      <input type="text" name="referral" aria-label="" /> {/* expect: a11y-missing-form-label */}
      <input type="text" name="vat" aria-labelledby=" " placeholder="VAT number" />{' '}
      {/* expect: a11y-missing-form-label */}
      <input type="text" name="company" aria-label="Company" /> {/* clean: a11y-missing-form-label */}
      <input {...register('promo')} /> {/* clean: a11y-missing-form-label */}
      <TextField label="Postal code" name="postal" /> {/* clean: a11y-missing-form-label */}
      <input type="submit" value="Place order" /> {/* clean: a11y-missing-form-label */}
    </form>
  );
}
