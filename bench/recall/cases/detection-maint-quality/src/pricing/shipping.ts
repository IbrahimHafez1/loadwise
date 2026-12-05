export interface Parcel {
  weightKg: number;
  country: string;
  express: boolean;
  fragile: boolean;
  insured: boolean;
  value: number;
  memberTier?: 'gold' | 'silver';
}

export function quoteShipping(parcel: Parcel): number {
  // expect: high-branch-complexity
  let price = 0;
  if (parcel.country === 'EG') {
    price = parcel.weightKg < 1 ? 40 : parcel.weightKg < 5 ? 75 : 120;
  } else if (parcel.country === 'SA' || parcel.country === 'AE') {
    price = parcel.weightKg < 1 ? 180 : 260;
  } else if (parcel.country === 'US') {
    price = 420;
  } else {
    price = 600;
  }
  if (parcel.express) price *= 1.5;
  if (parcel.fragile) price += 35;
  if (parcel.insured) {
    if (parcel.value > 5000) price += parcel.value * 0.02;
    else price += 25;
  }
  if (parcel.memberTier === 'gold') price *= 0.8;
  else if (parcel.memberTier === 'silver') price *= 0.9;
  if (parcel.weightKg > 30) price += 100;
  for (let kg = 10; kg < parcel.weightKg; kg += 5) price += 30;
  return Math.round(price);
}

// Fourteen decisions: one short of the limit.
export function shippingLabel(parcel: Parcel): string {
  // clean: high-branch-complexity
  const parts: string[] = [];
  if (parcel.express) parts.push('EXPRESS');
  if (parcel.fragile) parts.push('FRAGILE');
  if (parcel.insured) parts.push('INSURED');
  if (parcel.memberTier) parts.push(parcel.memberTier.toUpperCase());
  if (parcel.country === 'EG') parts.push('DOMESTIC');
  else if (parcel.country === 'SA') parts.push('GCC-SA');
  else if (parcel.country === 'AE') parts.push('GCC-AE');
  else parts.push('INTL');
  parts.push(parcel.weightKg > 20 ? 'HEAVY' : 'STANDARD');
  parts.push(parcel.value > 10000 ? 'HIGH-VALUE' : 'REGULAR');
  switch (parcel.country) {
    case 'EG':
      parts.push('EGP');
      break;
    case 'SA':
      parts.push('SAR');
      break;
    default:
      parts.push('USD');
  }
  for (const part of parts) if (!part) throw new Error('empty label part');
  return parts.join(' / ');
}

export interface CartItem {
  sku: string;
  price: number;
  quantity: number;
}

// Fifteen flat guard clauses read straight through; the guard discount keeps this under the limit.
export function priceCart(items: CartItem[], coupon?: string, region?: string): number {
  // clean: high-branch-complexity
  if (!items.length) return 0;
  if (items.length > 500) throw new Error('cart too large');
  if (items.some((item) => item.quantity < 0)) throw new Error('negative quantity');
  if (items.some((item) => item.price < 0)) throw new Error('negative price');
  if (coupon === 'VOID') return 0;
  if (region === 'blocked') throw new Error('region blocked');
  if (!region) return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  if (coupon && coupon.length > 32) throw new Error('coupon too long');
  if (region.length !== 2) throw new Error('bad region');
  if (items.length === 1) return items[0].price * items[0].quantity;
  if (coupon === 'FREE') return 0;
  if (coupon === 'TEST') throw new Error('test coupon');
  if (region === 'ZZ') throw new Error('retired region');
  if (items.length > 100 && !coupon) return -2;
  if (region === 'XX') return -1;
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return coupon === 'HALF' ? subtotal / 2 : subtotal;
}
