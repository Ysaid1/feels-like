import { describe, expect, it } from "vitest";
import { cityAt, nearestCity, parseCoords, roughKm } from "./places";
import { loadIndex } from "./testdata";

const index = loadIndex();

describe("parseCoords", () => {
  it("reads a pair the way map apps copy it: latitude first", () => {
    expect(parseCoords("52.4986, 13.4233")).toEqual([
      [13.4233, 52.4986],
      [52.4986, 13.4233],
    ]);
    expect(parseCoords("38.7118,-9.1305")[0]).toEqual([-9.1305, 38.7118]);
    expect(parseCoords("38.7118 -9.1305")[0]).toEqual([-9.1305, 38.7118]);
    expect(parseCoords("38.7118°, -9.1305°")[0]).toEqual([-9.1305, 38.7118]);
  });

  it("only offers the other order when it is a real position", () => {
    expect(parseCoords("95.1, 13.4")).toEqual([[95.1, 13.4]]); // 95 can't be a latitude
    // -122 can't be a latitude.
    expect(parseCoords("37.7599, -122.4148")).toEqual([[-122.4148, 37.7599]]);
    expect(parseCoords("-122.4148, 37.7599")).toEqual([[-122.4148, 37.7599]]);
  });

  it("reads hemisphere letters", () => {
    expect(parseCoords("52.4986° N, 13.4233° E")).toEqual([[13.4233, 52.4986]]);
    expect(parseCoords("38.7118 N 9.1305 W")).toEqual([[-9.1305, 38.7118]]);
    expect(parseCoords("33.86 S, 151.21 E")).toEqual([[151.21, -33.86]]);
  });

  it.each([
    ["Google Maps place", "https://www.google.com/maps/place/Kreuzberg/@52.4986,13.4033,14z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d52.4970!4d13.4110", [13.411, 52.497]],
    ["Google Maps view", "https://www.google.com/maps/@38.7118,-9.1305,17z", [-9.1305, 38.7118]],
    ["Google Maps search", "https://www.google.com/maps/search/?api=1&query=40.7484%2C-73.9857", [-73.9857, 40.7484]],
    ["Apple Maps", "https://maps.apple.com/?ll=48.8622,2.3338&q=Louvre", [2.3338, 48.8622]],
    ["OpenStreetMap marker", "https://www.openstreetmap.org/?mlat=55.6797&mlon=12.5906#map=17/55.6797/12.5906", [12.5906, 55.6797]],
    ["OpenStreetMap view", "https://www.openstreetmap.org/#map=16/41.4036/2.1744", [2.1744, 41.4036]],
    ["geo: link", "geo:35.6595,139.7005", [139.7005, 35.6595]],
  ])("finds the position in a %s link", (_, link, want) => {
    expect(parseCoords(link)).toEqual([want]);
  });

  it.each(["", "Oranienstraße 12", "350 5th Avenue", "12, 13, 14", "95.1, 213.4", "https://www.airbnb.com/rooms/123456", "1.2.3"])(
    "finds nothing in %j",
    (text) => {
      expect(parseCoords(text)).toEqual([]);
    },
  );
});

describe("which city a point is in", () => {
  it("finds the city whose box holds the point", () => {
    expect(cityAt(index, 13.4233, 52.4986)).toBe("berlin");
    expect(cityAt(index, -9.1305, 38.7118)).toBe("lisbon");
    expect(cityAt(index, 9.99, 53.55)).toBeNull(); // Hamburg
  });

  it("says how far the nearest city is", () => {
    const hamburg = nearestCity(index, 9.99, 53.55);
    expect(hamburg.slug).toBe("berlin");
    expect(hamburg.km).toBeGreaterThan(220);
    expect(hamburg.km).toBeLessThan(270);
    expect(nearestCity(index, -8.61, 41.15).slug).toBe("lisbon"); // Porto
    expect(nearestCity(index, 13.4, 52.5).km).toBe(0);
  });

  it("rounds distances the way people say them", () => {
    expect(roughKm(3.4)).toBe("3 km");
    expect(roughKm(47)).toBe("45 km");
    expect(roughKm(243)).toBe("240 km");
    expect(roughKm(1234)).toBe("1,230 km");
  });
});
