CREATE TABLE billing_partial_refunds (
  refund_id TEXT PRIMARY KEY NOT NULL,
  sub TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  tx TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0)
);
CREATE INDEX billing_partial_invoice ON billing_partial_refunds(sub, tx);
