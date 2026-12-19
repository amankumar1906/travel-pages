import { z } from "zod";
import { changeSchema, type Pin, type Travel } from "@itinerary/schema";
export { changeSchema, type Change } from "@itinerary/schema";
export const MAX_CHAT_IMAGE_CHARS = 1_000_000;
export const MAX_BOOKING_TEXT_CHARS = 12_000;

export type HistoryLine = { role: "user" | "assistant"; text: string };
export type ChatInput = {
  task: "chat";
  days: { date: string; stops: { name: string; address?: string; pin?: Pin; time?: string; travel?: Travel }[] }[];
  message: string;
  // At most one source for this turn. Neither belongs in the thread.
  image?: string;
  bookingText?: string;
  history: HistoryLine[];
  context?: { day: number; stop: number };
};

export const chatEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("progress"), stage: z.enum(["route", "detour", "weather"]) }),
  z.strictObject({ type: z.literal("delta"), text: z.string() }),
  z.strictObject({ type: z.literal("reference"), text: z.string(), source: z.enum(["route", "weather"]) }),
  z.strictObject({ type: z.literal("done"), change: changeSchema.nullable() }),
  z.strictObject({ type: z.literal("error"), message: z.string() }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;
export type ChatStage = Extract<ChatEvent, { type: "progress" }>["stage"];
