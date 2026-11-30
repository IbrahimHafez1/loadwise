SET lock_timeout = '5s';

ALTER TABLE orders DROP COLUMN legacy;
CREATE INDEX orders_created_at_idx ON orders (created_at);
