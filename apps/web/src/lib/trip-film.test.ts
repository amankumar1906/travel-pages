import { cameraAt } from "./trip-camera";
import { describe, expect, it } from "vitest";
import { fromTrip } from "./editor";
import type { PlayTrip, Point } from "./play-trip";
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
