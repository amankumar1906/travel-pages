import { cameraAt } from "./trip-camera";
import { describe, expect, it } from "vitest";
import { fromTrip } from "@itinerary/shared/editor";
import type { PlayTrip, Point } from "@itinerary/shared/play-trip";
import { buildFilm, frameAt, illumination } from "./trip-film";

const doc = fromTrip({ title: "Beach walk", days: [
  { date: "2027-05-25", activities: [{ name: "Cafe" }, { name: "Lookout", travel: { mode: "walk" } }] },
  { date: "2027-05-26", activities: [{ name: "Station" }] },
] });
const a: Point = [0, 0], b: Point = [.01, 0], c: Point = [.01, .01];
const data: PlayTrip = { days: [
  { stops: [{ point: a, path: null }, { point: c, path: [a, [.001, 0], [.002, 0], b, c], mode: "walk" }] },
  { stops: [{ point: [.1, 0], path: null }] },
] };

describe("Play trip", () => {
  it("shows the complete route before easing into Day 1 and returns to that same map at the end", () => {
    const film = buildFilm(doc, data);
    const wide = film.scenes.find(s => s.kind === "overview")!;
    expect(wide.start).toBeLessThan(film.places[0].arrival);
    const shot = (ms: number) => cameraAt(film, frameAt(film, ms), 1440, 880);
    const first = shot(wide.start);
    expect(first.zoom).toBeLessThan(14);
    expect(first.center[0]).toBeCloseTo(.05);
    expect(first).toEqual(shot(film.duration));
    expect(shot(wide.start + 900)).toEqual(first);
    expect(shot(film.places[0].arrival).zoom).toBeGreaterThan(16);
  });
  it("follows both routes through a stay and rewinds from first light to moonlight without changing day numbers", () => {
    const hotel: Point = [.015, .02];
    const destination: Point = [.1, 0];
    const film = buildFilm({ ...doc, days: [
      { ...doc.days[0], overnight: { kind: "stay", name: "Hill Inn", arrival: "walk", departure: "drive" } },
      doc.days[1],
    ] }, { days: [
      { ...data.days[0], stay: { point: hotel, path: [c, hotel], mode: "walk" } },
      { stops: [{ point: destination, path: [hotel, b, destination], mode: "drive" }] },
    ] });
    const stay = film.places[2];
    expect(stay.stop.name).toBe("Hill Inn");
    expect(stay.leg?.points).toEqual([c, hotel]);
    expect(film.chapters.map(p => p.stop.name)).toEqual(["Cafe", "Station"]);
    expect(film.chapters[1].leg?.points).toEqual([hotel, b, destination]);
    const chapter = film.scenes.find(s => s.kind === "chapter")!;
    expect(illumination(frameAt(film, film.chapters[1].arrival)).night).toBe(0);
    expect(illumination(frameAt(film, stay.arrival)).night).toBe(1);
    expect(illumination(frameAt(film, chapter.start + chapter.duration / 2)).warmth).toBeGreaterThan(.5);
    expect(illumination(frameAt(film, 0)).night).toBe(0);
    for (const scene of film.scenes.slice(1)) {
      const before = frameAt(film, scene.start - .01), after = frameAt(film, scene.start);
      expect(illumination(before).night).toBeCloseTo(illumination(after).night, 3);
      const left = cameraAt(film, before, 390, 844), right = cameraAt(film, after, 390, 844);
      expect(left.zoom).toBeCloseTo(right.zoom, 3);
      expect(left.center[0]).toBeCloseTo(right.center[0], 5);
      expect(left.pitch).toBeCloseTo(right.pitch, 3);
    }
  });
  it("follows the actual street by distance, reaching its bend halfway through playback", () => {
    const film = buildFilm(doc, data);
    const leg = film.scenes.find(scene => scene.kind === "move")!;
    const frame = frameAt(film, leg.start + leg.duration / 2);
    expect(frame.head?.[0]).toBeCloseTo(.01, 6);
    expect(frame.head?.[1]).toBeCloseTo(0, 6);
    expect(frame.scene.place.leg?.illustration).toBe(false);
    expect(frame.scene.place.stop.name).toBe("Lookout");
  });
});

it("seeks across empty days and holds a missing place without inventing a path", () => {
  const film = buildFilm(doc, { days: [
    { stops: [{ point: a, path: null }, { point: null, path: null }] }, data.days[1],
  ] });
  expect(film.places[1].leg).toBeUndefined();
  expect(film.places[2].leg).toBeUndefined();
  expect(frameAt(film, film.chapters[1].arrival).scene.place.day).toBe(1);
  expect(frameAt(film, film.duration).scene.kind).toBe("outro");
  const sparse = buildFilm({ ...doc, days: [{ stops: [], date: "2027-05-24" }, ...doc.days] },
    { days: [{ stops: [] }, ...data.days] });
  expect(sparse.chapters.map(p => p.day)).toEqual([1, 2]);
});

it("frames unmapped stops with their own day's area, then eases to the next known stop", () => {
  const pins: (Point | null)[][] = [
    [null, [135.77, 35]],
    [[139.7, 35.6], null, null, [139.78, 35.64]],
    [null, null],
  ];
  const trip = fromTrip({ title: "Japan", days: pins.map((day, i) => ({
    date: "2027-04-0" + (i + 1), activities: day.map((_, n) => ({ name: "Stop " + n })),
  })) });
  const film = buildFilm(trip, { days: pins.map(day => ({ stops: day.map(point => ({ point, path: null })) })) });
  for (const [width, height] of [[390, 844], [1440, 880]]) {
    const shot = (ms: number) => cameraAt(film, frameAt(film, ms), width, height);
    const area = shot(film.places[3].arrival);
    expect(area.center[0]).toBeCloseTo(139.74);
    expect(area.center[1]).toBeCloseTo(35.62);
    expect(area.zoom).toBeLessThan(14);
    expect(shot(film.places[4].arrival)).toEqual(area);
    expect(shot(film.places[5].arrival).zoom).toBeGreaterThan(16);
    expect(shot(film.places[0].arrival).zoom).toBeLessThan(14);
    expect(shot(film.places[6].arrival)).toEqual(shot(film.duration));
    for (const scene of film.scenes.slice(1)) {
      const left = shot(scene.start - .01), right = shot(scene.start);
      expect(left.zoom).toBeCloseTo(right.zoom, 4);
      expect(left.pitch).toBeCloseTo(right.pitch, 4);
      expect(left.bearing).toBeCloseTo(right.bearing, 4);
      expect(left.center[0]).toBeCloseTo(right.center[0], 6);
      expect(left.center[1]).toBeCloseTo(right.center[1], 6);
      if (scene.kind === "stop" && !scene.place.point) {
        expect(frameAt(film, scene.start).head).toBeNull();
        expect(scene.place.leg).toBeUndefined();
      }
    }
  }
});

it("keeps a wide view when none of the days have a mapped stop", () => {
  const film = buildFilm(doc, { days: doc.days.map(({ stops }) => ({
    stops: stops.map(() => ({ point: null, path: null })),
  })) });
  const shot = (ms: number) => cameraAt(film, frameAt(film, ms), 390, 844);
  expect(shot(film.duration).zoom).toBeLessThan(3);
  for (const place of film.places) expect(shot(place.arrival)).toEqual(shot(film.duration));
});

it("keeps a flight over the Pacific on a short, explicitly illustrative arc", () => {
  const film = buildFilm(doc, { days: [
    { stops: [{ point: [165, 35], path: null }, { point: [-165, 35], path: null, mode: "flight" }] }, data.days[1],
  ] });
  const leg = film.scenes.find(s => s.kind === "move")!;
  expect(leg?.place.leg?.illustration).toBe(true);
  const { head } = frameAt(film, leg.start + leg.duration / 2);
  expect(Math.abs(head![0])).toBeCloseTo(180, 2);
  expect(head![1]).toBeGreaterThan(35);
});


it("pulls back from street level between days and ends on the whole trip", () => {
  const film = buildFilm(doc, data);
  const camera = (t: number) => cameraAt(film, frameAt(film, t), 1100, 780);
  const chapter = film.scenes.find(s => s.kind === "chapter")!;
  expect(camera(0).zoom).toBeLessThan(2);
  expect(camera(chapter.start).zoom).toBeGreaterThan(16);
  expect(camera(chapter.start + chapter.duration / 2).zoom).toBeLessThan(13);
  expect(camera(film.duration).zoom).toBeLessThan(13);
  expect(camera(film.duration).center[0]).toBeCloseTo(.05);
  for (const scene of film.scenes.slice(1)) {
    const a = camera(scene.start - .01);
    const b = camera(scene.start);
    expect(a.zoom).toBeCloseTo(b.zoom, 3);
    expect(a.center[0]).toBeCloseTo(b.center[0], 5);
    expect(a.center[1]).toBeCloseTo(b.center[1], 5);
    expect(a.bearing).toBeCloseTo(b.bearing, 3);
  }
});

it("shows an overnight train through dusk and sunrise without assuming a road or a hotel", () => {
  const transit = { kind: "transit", mode: "train" } as const;
  const film = buildFilm({ ...doc, days: [{ ...doc.days[0], overnight: transit }, doc.days[1]] }, data);
  const move = film.scenes.find(s => s.kind === "move" && s.place.day === 1)!;
  expect(move.place.leg).toMatchObject({ illustration: true, mode: "train" });
  expect(film.places).toHaveLength(3);
  const dawn = move.start + move.duration;
  expect(illumination(frameAt(film, dawn)).night).toBe(1);
  expect(illumination(frameAt(film, film.chapters[1].arrival)).night).toBe(0);
  for (const boundary of [move.start, dawn, film.chapters[1].arrival]) {
    const a = cameraAt(film, frameAt(film, boundary - .01), 1024, 768);
    const b = cameraAt(film, frameAt(film, boundary), 1024, 768);
    expect(a.zoom).toBeCloseTo(b.zoom, 4);
    expect(a.bearing).toBeCloseTo(b.bearing, 4);
  }
});

it("never connects two places through an unresolved hotel, even when the end points are mapped", () => {
  const film = buildFilm({ ...doc, days: [
    { ...doc.days[0], overnight: { kind: "stay", name: "Unknown" } }, doc.days[1],
  ] }, data);
  expect(film.places[2]).toMatchObject({ stay: true, point: null });
  expect(film.places.slice(2).every(p => !p.leg)).toBe(true);
  expect(frameAt(film, film.duration).scene.kind).toBe("outro");
});

it("skips the dotted line when a night is blank and returns to daylight after the transition", () => {
  const film = buildFilm(doc, data);
  const change = film.scenes.find(s => s.kind === "chapter")!;
  expect(change.place.leg).toBeUndefined();
  expect(illumination(frameAt(film, change.start)).night).toBe(0);
  expect(illumination(frameAt(film, change.start + change.duration / 2)).night).toBe(1);
  expect(illumination(frameAt(film, change.start + change.duration)).night).toBe(0);
});

it("makes the final instant reachable with the player's one-millisecond range input", () => {
  const film = buildFilm(doc, data);
  expect(Number.isInteger(film.duration)).toBe(true);
  expect(film.chapters.every(place => Number.isInteger(place.arrival))).toBe(true);
});

it("pulls back before traversing a long flight so the marker stays in view", () => {
  const film = buildFilm(doc, { days: [
    { stops: [{ point: [-118, 34], path: null }, { point: [2, 49], path: null, mode: "flight" }] }, data.days[1],
  ] });
  const move = film.scenes.find(s => s.kind === "move")!;
  for (let i = 0; i < 100; i++) {
    const frame = frameAt(film, move.start + move.duration * i / 100);
    const camera = cameraAt(film, frame, 390, 840);
    const pxPerDegree = 512 * 2 ** camera.zoom / 360;
    expect(Math.abs(camera.center[0] - frame.head![0]) * pxPerDegree).toBeLessThan(160);
    expect(Math.abs(camera.center[1] - frame.head![1]) * pxPerDegree).toBeLessThan(160);
  }
});
