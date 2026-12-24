import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetScan, myScanIds, rememberScan } from "./my-scans";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("my scans", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("keeps the newest first and each one once", () => {
    [1, 2, 1].forEach((n) => rememberScan(id(n)));
    expect(myScanIds()).toEqual([id(1), id(2)]);
    forgetScan(id(1));
    expect(myScanIds()).toEqual([id(2)]);
  });

  it("keeps no more than the server accepts in one request", () => {
    for (let n = 0; n < 105; n++) rememberScan(id(n));
    expect(myScanIds()).toHaveLength(100);
    expect(myScanIds()[0]).toBe(id(104));
  });

  it.each(["{broken", '"text"', '{"a":1}', '[1,null,"../x"]'])("ignores damaged storage: %s", (value) => {
    localStorage.setItem("my-scans", value);
    expect(myScanIds()).toEqual([]);
  });

  it("does not stop a scan when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(() => rememberScan(id(1))).not.toThrow();
    expect(myScanIds()).toEqual([]);
  });
});
