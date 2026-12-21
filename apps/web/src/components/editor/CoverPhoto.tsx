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
import kiyomizu from "@/assets/kyoto-panorama.webp";
import lantern from "@/assets/lantern.webp";
import street from "@/assets/street.webp";
import garden from "@/assets/garden.webp";
import evening from "@/assets/evening.webp";

export const photos = {
  alpine, coast, desert, island, inari, grove, yasaka, matcha,
  spring, river, blossom, kiyomizu, lantern, street, garden, evening,
};

export const names: Record<keyof typeof photos, string> = {
  alpine: "Alpine", coast: "Coast", desert: "Desert", island: "Island",
  inari: "Torii gates", grove: "Bamboo grove", yasaka: "Pagoda", matcha: "Matcha",
  spring: "Spring train", river: "River", blossom: "Blossoms", kiyomizu: "Temple",
  lantern: "Lanterns", street: "Old town", garden: "Garden", evening: "Evening",
};

export function CoverPhoto({ cover, eager }: { cover: string; eager?: boolean }) {
  if (cover === "plain") return null;
  const image = photos[cover as keyof typeof photos];
  return (
    <img
      src={image ?? cover}
      className="fill-image"
      alt=""
      loading={eager ? "eager" : "lazy"}
      style={{ objectFit: "cover", objectPosition: cover === "alpine" ? "50% 22%" : cover === "kiyomizu" ? "50% 47%" : "50% 48%" }}
    />
  );
}
