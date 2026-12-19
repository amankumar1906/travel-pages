-- Runs once, when the compose database is first created.
-- The API tests and the browser tests each get a database of their own.
CREATE DATABASE itinerary_test OWNER itinerary;
CREATE DATABASE itinerary_e2e OWNER itinerary;
