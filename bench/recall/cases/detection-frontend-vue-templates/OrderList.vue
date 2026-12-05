<!--
  Order lists. Positives filter list items with a v-if on the v-for element itself, which reads the
  loop variable for every item on every render (and in Vue 3 runs before the loop variable exists);
  negatives filter in a computed list, wrap the loop in a <template v-if>, use v-show, or gate the
  whole list on component state.
-->
<template>
  <section>
    <ul>
      <li v-for="order in orders" v-if="order.paid" :key="order.id">{{ order.total }}</li>
      <!-- expect: vue-v-if-with-v-for -->
      <li v-for="(item, index) in items" :key="item.id" v-if="index < limit">{{ item.name }}</li>
      <!-- expect: vue-v-if-with-v-for -->
      <li v-for="{ id, active } in users" :key="id" v-if="active">{{ id }}</li>
      <!-- expect: vue-v-if-with-v-for -->
      <OrderRow v-for="row in rows" :key="row.id" :row="row" v-if="!row.archived" />
      <!-- expect: vue-v-if-with-v-for (reported on the v-if line above) -->
    </ul>
    <ul>
      <li v-for="order in paidOrders" :key="order.id">{{ order.total }}</li>
      <!-- clean: vue-v-if-with-v-for -->
      <li v-for="order in orders" v-if="showOrders" :key="order.id">{{ order.total }}</li>
      <!-- clean: vue-v-if-with-v-for -->
      <li v-for="tag in tags" :key="tag.name" v-show="tag.visible">{{ tag.name }}</li>
      <!-- clean: vue-v-if-with-v-for -->
      <li v-for="row in rows" :key="row.id" v-if="mode === 'row'">{{ row.id }}</li>
      <!-- clean: vue-v-if-with-v-for -->
      <template v-for="order in orders" :key="order.id">
        <li v-if="order.paid">{{ order.total }}</li>
        <!-- clean: vue-v-if-with-v-for -->
      </template>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

const orders = ref<{ id: string; paid: boolean; total: number }[]>([]);
const paidOrders = computed(() => orders.value.filter((order) => order.paid));
</script>
