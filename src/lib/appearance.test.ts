import { describe, expect, it } from "vitest";
import { APPEARANCE_KEY, mirrorAppearance, parseAppearance, seedAppearance } from "./appearance";
import { useStore } from "./store";

describe("appearance mirror", () => {
  it("round-trips through localStorage", () => {
    mirrorAppearance({ fontSize: 15, density: "compact", tint: 1.2, accentHue: 145, surfaceHue: 215, surfaceSat: 14, appearance: "dark", defaultView: "grid" });
    const stored = JSON.parse(localStorage.getItem(APPEARANCE_KEY)!);
    expect(stored).toMatchObject({ fontSize: 15, density: "compact", accentHue: 145, defaultView: "grid" });
    seedAppearance();
    const s = useStore.getState();
    expect([s.fontSize, s.density, s.defaultView, s.accentHue]).toEqual([15, "compact", "grid", 145]);
  });

  it("drops bad values and unknown keys", () => {
    expect(parseAppearance({ fontSize: "big", density: "huge", appearance: "dark", bogus: 1 })).toEqual({ appearance: "dark" });
    expect(parseAppearance(null)).toEqual({});
  });
});
