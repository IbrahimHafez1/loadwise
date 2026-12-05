// Live board components written with render functions. Positives register global listeners, timers or
// sockets on mount with no unmount cleanup, or render a dynamic h() list without keys; negatives
// release on unmount, key every row, or render a fixed list.
import { defineComponent, h, onBeforeUnmount, onMounted, onUnmounted, ref } from 'vue';

interface Ticket {
  id: number;
  title: string;
}

export const LiveClock = defineComponent({
  setup() {
    const now = ref(Date.now());
    // expect-next: vue-watch-missing-cleanup
    onMounted(() => {
      setInterval(() => (now.value = Date.now()), 1000);
    });
    return () => h('time', String(now.value));
  },
});

export const LiveClockCleaned = defineComponent({
  setup() {
    const now = ref(Date.now());
    let timer: ReturnType<typeof setInterval> | undefined;
    // clean-next: vue-watch-missing-cleanup
    onMounted(() => {
      timer = setInterval(() => (now.value = Date.now()), 1000);
    });
    onUnmounted(() => clearInterval(timer));
    return () => h('time', String(now.value));
  },
});

export const ViewportWidth = defineComponent({
  setup() {
    const width = ref(0);
    const onResize = () => (width.value = window.innerWidth);
    onMounted(() => window.addEventListener('resize', onResize)); // clean: vue-watch-missing-cleanup
    onBeforeUnmount(() => window.removeEventListener('resize', onResize));
    return () => h('span', String(width.value));
  },
});

export const TicketFeed = defineComponent({
  data() {
    return { socket: null as WebSocket | null, tickets: [] as Ticket[] };
  },
  // expect-next: vue-watch-missing-cleanup
  mounted() {
    this.socket = new WebSocket('wss://example.com/tickets');
    window.addEventListener('online', () => this.socket?.send('resync'));
  },
  render() {
    return h(
      'ul',
      null,
      this.tickets.map((ticket: Ticket) => h('li', { key: ticket.id }, ticket.title)),
    );
  },
});

export const TicketFeedCleaned = defineComponent({
  data() {
    return { socket: null as WebSocket | null };
  },
  // clean-next: vue-watch-missing-cleanup
  mounted() {
    this.socket = new WebSocket('wss://example.com/tickets');
  },
  beforeUnmount() {
    this.socket?.close();
  },
  render() {
    return h('p', 'tickets');
  },
});

export function ticketList(tickets: Ticket[]) {
  return h(
    'ul',
    tickets.map((ticket) => h('li', { class: 'ticket' }, ticket.title)), // expect: vue-v-for-missing-key
  );
}

export function keyedTicketList(tickets: Ticket[]) {
  return h(
    'ul',
    tickets.map((ticket) => h('li', { key: ticket.id, class: 'ticket' }, ticket.title)), // clean: vue-v-for-missing-key
  );
}

export function priorityLegend() {
  const priorities = ['low', 'medium', 'high'];
  return h(
    'ul',
    priorities.map((priority) => h('li', null, priority)), // clean: vue-v-for-missing-key
  );
}
