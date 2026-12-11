// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createModalFullscreen } from "./modalFullscreen.js";

let fullscreenElement = null;

beforeEach(() => {
  fullscreenElement = null;
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreenElement });
  document.documentElement.requestFullscreen = vi.fn(async () => {
    fullscreenElement = document.documentElement;
  });
  document.exitFullscreen = vi.fn(async () => {
    fullscreenElement = null;
  });
});

describe("createModalFullscreen", () => {
  it("enters and leaves page full screen", async () => {
    const states = [];
    const fs = createModalFullscreen((v) => states.push(v));
    await fs.toggle();
    expect(states).toEqual([true]);
    expect(document.documentElement.requestFullscreen).toHaveBeenCalledOnce();
    fs.toggle();
    expect(states).toEqual([true, false]);
    expect(document.exitFullscreen).toHaveBeenCalledOnce();
  });

  it("restores the modal when the browser leaves full screen (Esc)", async () => {
    const states = [];
    const fs = createModalFullscreen((v) => states.push(v));
    await fs.enter();
    fullscreenElement = null;
    fs.handleFullscreenChange();
    expect(states).toEqual([true, false]);
    expect(document.exitFullscreen).not.toHaveBeenCalled();
  });

  it("does not leave a full screen it did not enter", async () => {
    fullscreenElement = document.documentElement;
    const states = [];
    const fs = createModalFullscreen((v) => states.push(v));
    await fs.enter();
    expect(document.documentElement.requestFullscreen).not.toHaveBeenCalled();
    fs.exit();
    expect(states).toEqual([true, false]);
    expect(document.exitFullscreen).not.toHaveBeenCalled();
  });

  it("still maximizes when full screen is refused", async () => {
    document.documentElement.requestFullscreen = vi.fn(async () => { throw new Error("denied"); });
    const states = [];
    const fs = createModalFullscreen((v) => states.push(v));
    await fs.enter();
    expect(states).toEqual([true]);
    fs.exit();
    expect(states).toEqual([true, false]);
    expect(document.exitFullscreen).not.toHaveBeenCalled();
  });
});
