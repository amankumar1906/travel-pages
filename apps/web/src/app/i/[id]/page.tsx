import type { Metadata } from "next";
import { Suspense } from "react";
import { EditorLoading } from "@/components/editor/EditorFrame";
import { TripPage } from "@/components/editor/TripPage";

export const metadata: Metadata = { title: "Itinerary" };

/** An itinerary, at the URL it can always be reopened from. */
export default function Page({ params }: PageProps<"/i/[id]">) {
  return (
    <Suspense fallback={<EditorLoading />}>
      {params.then(({ id }) => (
        <TripPage key={id} id={id} />
      ))}
    </Suspense>
  );
}
