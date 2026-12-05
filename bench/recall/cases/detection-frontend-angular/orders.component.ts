// Orders screens. Positives re-check the whole subtree on every event, recreate every row when the
// list is replaced, or keep an endless subscription alive after the component is destroyed;
// negatives use OnPush, trackBy or `@for (...; track ...)`, takeUntilDestroyed and HttpClient.
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common';
import { Subject, interval, takeUntil } from 'rxjs';

interface Order {
  id: string;
  total: number;
}

// expect-next: angular-default-change-detection
@Component({
  selector: 'app-order-list',
  template: `<ul><li *ngFor="let order of orders">{{ order.total }}</li></ul>`, // expect: angular-ngfor-missing-trackby
})
export class OrderListComponent implements OnInit {
  orders: Order[] = [];
  now = 0;

  ngOnInit(): void {
    interval(1000).subscribe((tick) => (this.now = tick)); // expect: angular-subscribe-without-cleanup
  }
}

// clean-next: angular-default-change-detection
@Component({
  selector: 'app-order-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<tr *ngFor="let order of orders; trackBy: trackById"><td>{{ order.total }}</td></tr>`, // clean: angular-ngfor-missing-trackby
})
export class OrderTableComponent {
  private readonly http = inject(HttpClient);
  orders: Order[] = [];
  now = 0;

  constructor() {
    // clean-next: angular-subscribe-without-cleanup
    interval(1000)
      .pipe(takeUntilDestroyed())
      .subscribe((tick) => (this.now = tick));
    this.http.get<Order[]>('/api/orders').subscribe((orders) => (this.orders = orders)); // clean: angular-subscribe-without-cleanup
  }

  trackById(_index: number, order: Order): string {
    return order.id;
  }
}

// clean-next: angular-default-change-detection
@Component({
  selector: 'app-order-feed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (order of orders; track order.id) { <p>{{ order.total }}</p> } <span *ngFor="let size of [10, 25, 50]">{{ size }}</span>`, // clean: angular-ngfor-missing-trackby
})
export class OrderFeedComponent implements OnInit, OnDestroy {
  private readonly destroyed = new Subject<void>();
  orders: Order[] = [];
  now = 0;

  ngOnInit(): void {
    // clean-next: angular-subscribe-without-cleanup
    interval(5000)
      .pipe(takeUntil(this.destroyed))
      .subscribe((tick) => (this.now = tick));
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }
}
