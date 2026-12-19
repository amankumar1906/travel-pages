-- Existing trip links start without a conversation. One row and version
-- cover both the plan and its review so approval can update them together.
ALTER TABLE trips ADD COLUMN thread jsonb;
