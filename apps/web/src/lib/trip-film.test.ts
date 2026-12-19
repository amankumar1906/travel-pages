import { cameraAt } from "./trip-camera";
import { describe, expect, it } from "vitest";
import { fromTrip } from "./editor";
import type { PlayTrip, Point } from "./play-trip";
import { buildFilm, frameAt } from "./trip-film";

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
