export * from './products.js';
export { stockFor } from './inventory.js'; // expect: dependency-cycle
