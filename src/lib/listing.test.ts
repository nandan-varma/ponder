import { beforeEach, describe, expect, it, vi } from "vitest";

const listDir = vi.fn();
vi.mock("./api", () => ({ api: { listDir: (p: string) => listDir(p), gitInfo: async () => null } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { reload, useListing } = await import("./listing");

describe("reload", () => {
  beforeEach(() => {
    listDir.mockReset();
    useListing.setState({ path: "/d" });
  });

  it("coalesces a burst into one follow-up load", async () => {
    const resolvers: (() => void)[] = [];
    listDir.mockImplementation(() => new Promise((r) => resolvers.push(() => r([]))));
    const first = reload("/d");
    const burst = [reload("/d"), reload("/d"), reload("/d")];
    expect(burst[0]).toBe(burst[2]);
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]!();
    await first;
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]!();
    await Promise.all(burst);
    expect(listDir).toHaveBeenCalledTimes(2);
  });
});
