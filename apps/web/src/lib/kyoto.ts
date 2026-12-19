import type { Trip } from "@itinerary/schema";

// The preview is a local document. Only an explicit copy creates a stored trip.
export const kyoto: Trip = {
  title: "Four days in Kyoto",
  days: [
    {
      date: "2027-04-02",
      cover: "inari",
      activities: [
        { name: "Fushimi Inari Shrine", time: "08:00", address: "Fushimi Ward", notes: "Go early." },
        { name: "Lunch at Nishiki Market", time: "12:30", address: "Nakagyo Ward", notes: "Try the grilled rice crackers and a rolled omelette." },
        { name: "Kiyomizu-dera", time: "15:00", address: "Higashiyama Ward", notes: "Walk down the old shopping streets on the way back." },
      ],
    },
    {
      date: "2027-04-03",
      cover: "grove",
      activities: [
        { name: "Arashiyama Bamboo Grove", time: "07:30", address: "Sagano, Ukyo Ward", notes: "Take the quiet path through the grove before breakfast." },
        { name: "Tenryu-ji garden", time: "09:30", address: "Arashiyama, Ukyo Ward", notes: "Leave time to sit by the pond." },
        { name: "Togetsukyo Bridge", time: "12:00", address: "Katsura River, Arashiyama", notes: "Walk along the river and find a spot for lunch." },
      ],
    },
    {
      date: "2027-04-04",
      cover: "yasaka",
      activities: [
        { name: "Yasaka Pagoda", time: "08:30", address: "Higashiyama Ward", notes: "Meet on the stone lane below the pagoda for photos." },
        { name: "Matcha in Gion", time: "11:00", address: "Hanamikoji Street, Gion", notes: "Look for a tea house serving seasonal wagashi." },
        { name: "Dinner in Pontocho", time: "18:30", address: "Pontocho Alley, Nakagyo Ward", notes: "Cross the river on foot at dusk." },
      ],
    },
    {
      date: "2027-04-05",
      cover: "spring",
      activities: [
        { name: "Philosopher’s Path", time: "09:00", address: "Sakyo Ward", notes: "Follow the canal south from the Silver Pavilion." },
        { name: "Nanzen-ji", time: "11:30", address: "Fukuchicho, Sakyo Ward", notes: "Look for the brick aqueduct behind the temple." },
        { name: "Kamogawa at sunset", time: "17:30", address: "Sanjo Bridge, Kyoto", notes: "Pick up a picnic and sit along the river." },
      ],
    },
  ],
};
