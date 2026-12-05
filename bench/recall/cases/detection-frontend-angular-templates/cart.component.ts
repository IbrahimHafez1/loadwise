// Cart screens. Positives call a method that loops over the cart from a template binding, so it runs on
// every change detection pass; negatives are cheap methods, event handlers, methods only used in a
// comment or from code, and values computed once into fields.
import { ChangeDetectionStrategy, Component } from '@angular/core';

interface Line {
  sku: string;
  price: number;
  quantity: number;
  discount: number;
}

@Component({
  selector: 'app-cart-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p>Total: {{ total() }}</p>
    <ul>
      <li *ngFor="let line of visibleLines(); trackBy: bySku">{{ line.sku }}</li>
    </ul>
    <app-badge [count]="this.lineCount()" [empty]="isEmpty()"></app-badge>
    @if (expensiveLines().length > 0) {
      <p>{{ label('Expensive items') }}</p>
    }
    <button (click)="checkout()">Checkout</button>
  `,
})
export class CartSummaryComponent {
  lines: Line[] = [];
  readonly subtotal = 0;

  total(): number {
    // expect: angular-template-method-call
    return this.lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  }

  visibleLines(): Line[] {
    // expect: angular-template-method-call
    return this.lines.filter((line) => line.quantity > 0);
  }

  lineCount(): number {
    // expect: angular-template-method-call
    let count = 0;
    for (const line of this.lines) count += line.quantity;
    return count;
  }

  expensiveLines(): Line[] {
    // expect: angular-template-method-call
    return [...this.lines].sort((left, right) => right.price - left.price).slice(0, 3);
  }

  isEmpty(): boolean {
    // clean: angular-template-method-call
    return this.lines.length === 0;
  }

  label(text: string): string {
    // clean: angular-template-method-call
    return text.toUpperCase();
  }

  checkout(): void {
    // clean: angular-template-method-call
    const payload = this.lines.map((line) => ({ sku: line.sku, quantity: line.quantity }));
    console.log(payload);
  }

  bySku(index: number, line: Line): string {
    return line.sku;
  }
}

@Component({
  selector: 'app-cart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cart.component.html',
})
export class CartComponent {
  lines: Line[] = [];
  count = 0;

  itemCount(): number {
    // expect: angular-template-method-call
    return this.lines.reduce((sum, line) => sum + line.quantity, 0);
  }

  hasDiscount(): boolean {
    // expect: angular-template-method-call
    return this.lines.some((line) => line.discount > 0);
  }

  discountedTotal(): number {
    // expect: angular-template-method-call
    return this.lines.reduce((sum, line) => sum + line.price * (1 - line.discount) * line.quantity, 0);
  }

  legacyTotal(): number {
    // clean: angular-template-method-call
    return this.lines.reduce((sum, line) => sum + line.price, 0);
  }

  recalculate(): void {
    // clean: angular-template-method-call
    this.count = this.lines.reduce((sum, line) => sum + line.quantity, 0);
  }

  exportLines(): string {
    // clean: angular-template-method-call
    return this.lines.map((line) => line.sku).join(',');
  }
}
