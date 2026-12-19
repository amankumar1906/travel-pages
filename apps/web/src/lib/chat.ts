import { z } from "zod";
import { changeSchema, type Travel } from "@itinerary/schema";
export { changeSchema, type Change } from "@itinerary/schema";
export type HistoryLine = { role: "user" | "assistant"; text: string };
export type ChatInput = {
  task: "chat";
  days: { date: string; stops: { name: string; address?: string; time?: string; travel?: Travel }[] }[];
  message: string;
  history: HistoryLine[];
  context?: { day: number; stop: number };
};

export const chatEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("delta"), text: z.string() }),
  z.strictObject({ type: z.literal("reference"), text: z.string(), source: z.enum(["route", "weather"]) }),
  z.strictObject({ type: z.literal("done"), change: changeSchema.nullable() }),
  z.strictObject({ type: z.literal("error"), message: z.string() }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;
