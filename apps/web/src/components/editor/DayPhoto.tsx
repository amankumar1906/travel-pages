import Image from "next/image";
import alpine from "@/assets/alpine.webp";
import coast from "@/assets/coast.webp";
import desert from "@/assets/desert.webp";
import island from "@/assets/island.webp";
import inari from "@/assets/inari.webp";
import grove from "@/assets/grove.webp";
import yasaka from "@/assets/yasaka.webp";
import matcha from "@/assets/matcha.webp";
import spring from "@/assets/spring.webp";
import river from "@/assets/river.webp";
import blossom from "@/assets/blossom.webp";
import kiyomizu from "@/assets/kiyomizu.webp";
import lantern from "@/assets/lantern.webp";
import street from "@/assets/street.webp";
import garden from "@/assets/garden.webp";
import evening from "@/assets/evening.webp";

const landscapes = ["alpine", "coast", "desert", "island"] as const;
const photos = {
  alpine, coast, desert, island, inari, grove, yasaka, matcha,
  spring, river, blossom, kiyomizu, lantern, street, garden, evening,
};

export const names: Record<keyof typeof photos, string> = {
  alpine: "Alpine", coast: "Coast", desert: "Desert", island: "Island",
  inari: "Torii gates", grove: "Bamboo grove", yasaka: "Pagoda", matcha: "Matcha",
  spring: "Spring train", river: "River", blossom: "Blossoms", kiyomizu: "Temple",
  lantern: "Lanterns", street: "Old town", garden: "Garden", evening: "Evening",
};

export function dayCover(index: number, choice?: string) {
  return choice ?? landscapes[index % landscapes.length];
}

export function DayPhoto({ cover, sizes, eager }: { cover: string; sizes: string; eager?: boolean }) {
  if (cover === "plain") return null;
  const image = photos[cover as keyof typeof photos];
  return (
    <Image
      src={image ?? cover}
      fill
      alt=""
      loading={eager ? "eager" : "lazy"}
      sizes={sizes}
      style={{ objectFit: "cover", objectPosition: cover === "alpine" ? "50% 22%" : "50% 48%" }}
    />
  );
}
