import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/caveat/latin-500.css";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Travel Pages | Day-by-day itinerary planner",
    template: "%s · Travel Pages",
  },
  description: "Create a day-by-day travel itinerary or paste an existing plan. Arrange stops, add notes and reopen your trip with one link.",
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>{children}</body>
    </html>
  );
}
