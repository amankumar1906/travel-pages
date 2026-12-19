import type { Travel, TravelMode, Trip } from "@itinerary/schema";

function estimate(mode: TravelMode, minutes: number, km: number): Travel {
  return { mode, minutes, km, source: "estimate" };
}

// The preview is a local document. Only an explicit copy creates a stored trip.
const stay = { kind: "stay", name: "Hotel Gracery Kyoto Sanjo", address: "Nakagyo Ward, Kyoto" } as const;

export const kyoto: Trip = {
  title: "Four days in Kyoto",
  cover: "kiyomizu",
  days: [
    {
      date: "2027-04-02",
      overnight: { ...stay, arrival: "walk", departure: "train" },
      activities: [
        { name: "Fushimi Inari Shrine", time: "08:00", address: "Fushimi Ward", notes: "Go early." },
        { name: "Lunch at Nishiki Market", time: "12:30", address: "Nishiki Market, Japan", notes: "In Nakagyo Ward. Try the grilled rice crackers and a rolled omelette.", travel: estimate("transit", 35, 5) },
        { name: "Kiyomizu-dera", time: "15:00", address: "Higashiyama Ward", notes: "Walk down the old shopping streets on the way back.", travel: estimate("walk", 40, 2.8) },
      ],
    },
    {
      date: "2027-04-03",
      overnight: { ...stay, arrival: "train", departure: "walk" },
      activities: [
        { name: "Arashiyama Bamboo Grove", time: "07:30", address: "Okochi Sanso, Japan", notes: "Meet outside the villa gate and follow the bamboo path before breakfast." },
        { name: "Tenryu-ji garden", time: "09:30", address: "Tenryu-ji, Kyoto", notes: "Leave time to sit by the pond.", travel: estimate("walk", 5, 0.3) },
        { name: "Iwatayama Monkey Park", time: "12:00", address: "Iwatayama Monkey Park, Japan", notes: "Cross Togetsukyo Bridge and follow the trail up the hill.", travel: estimate("walk", 30, 1.6) },
      ],
    },
    {
      date: "2027-04-04",
      overnight: { ...stay, arrival: "walk", departure: "transit" },
      activities: [
        { name: "Yasaka Pagoda", time: "08:30", address: "Higashiyama Ward", notes: "Meet on the stone lane below the pagoda for photos." },
        { name: "Matcha in Gion", time: "11:00", address: "Gion Corner, Kyoto", notes: "Look for a tea house serving seasonal wagashi.", travel: estimate("walk", 15, 1) },
        { name: "Dinner in Pontocho", time: "18:30", address: "Pontocho, Kyoto", notes: "Cross the river on foot at dusk.", travel: estimate("walk", 12, 0.8) },
      ],
    },
    {
      date: "2027-04-05",
      activities: [
        { name: "Philosopher’s Path", time: "09:00", address: "Philosopher’s Walk, Kyoto", notes: "Follow the canal south from the Silver Pavilion." },
        { name: "Nanzen-ji", time: "11:30", address: "Sakyo Ward", notes: "Look for the brick aqueduct behind the temple.", travel: estimate("walk", 15, 1) },
        { name: "Kamogawa at sunset", time: "17:30", address: "Sanjo Ohashi Bridge, Japan", notes: "Pick up a picnic and sit along the river.", travel: estimate("walk", 30, 2.2) },
      ],
    },
  ],
};
