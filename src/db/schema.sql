CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('customer','restaurant','rider','admin')),
  email text UNIQUE, password_hash text,
  lat double precision, lng double precision
);
CREATE TABLE riders (
  id uuid PRIMARY KEY REFERENCES users,
  capacity int NOT NULL CHECK (capacity > 0),
  active_load int NOT NULL DEFAULT 0,
  CHECK (active_load BETWEEN 0 AND capacity)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users,
  restaurant_id uuid NOT NULL REFERENCES users,
  rider_id uuid REFERENCES riders,
  status text NOT NULL DEFAULT 'PLACED' CHECK (status IN
    ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
  total int NOT NULL CHECK (total > 0),
  idem_key text NOT NULL, request_hash text NOT NULL,
  paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idem_key)
);
CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders,
  rider_id uuid NOT NULL REFERENCES riders,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN
    ('PENDING','ACCEPTED','EXPIRED','CANCELLED')),
  expires_at timestamptz NOT NULL,
  UNIQUE (order_id, rider_id)
);
CREATE UNIQUE INDEX one_active_offer ON offers(order_id)
  WHERE status IN ('PENDING','ACCEPTED');
CREATE INDEX ON offers(rider_id, status);
CREATE INDEX ON orders(status);
CREATE TABLE payment_events (id text PRIMARY KEY, received_at timestamptz DEFAULT now());
CREATE TABLE order_events (
  id bigserial PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders,
  type text NOT NULL, detail jsonb, at timestamptz DEFAULT now()
);ALTER TABLE orders ADD COLUMN IF NOT EXISTS drop_lat double precision, ADD COLUMN IF NOT EXISTS drop_lng double precision;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS drop_lat double precision, ADD COLUMN IF NOT EXISTS drop_lng double precision;
