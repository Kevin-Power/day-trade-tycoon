import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DESKTOP_QUERY,
  PHONE_LANDSCAPE_QUERY,
  TABLET_QUERY,
  viewportLayout,
} from "./use-terminal-layout.ts";

/** A media query evaluator for one screen: width, height and whether the main pointer is a finger. */
function screen(width: number, height: number, coarse: boolean) {
  return (query: string): boolean => {
    if (query === PHONE_LANDSCAPE_QUERY) return width > height && height <= 500 && coarse;
    if (query === DESKTOP_QUERY) return width >= 1200;
    if (query === TABLET_QUERY) return width >= 768;
    throw new Error(`unexpected query ${query}`);
  };
}

test("phones get the phone layout held upright or sideways (2026-11-29)", () => {
  assert.equal(viewportLayout(screen(390, 844, true)), "phone");
  assert.equal(viewportLayout(screen(844, 390, true)), "phone");
  assert.equal(viewportLayout(screen(932, 430, true)), "phone");
  assert.equal(viewportLayout(screen(667, 375, true)), "phone");
  assert.equal(viewportLayout(screen(750, 342, true)), "phone");
});

test("tablets and desks keep their layouts; a short desk window with a mouse is not a phone", () => {
  assert.equal(viewportLayout(screen(1133, 744, true)), "tablet");
  assert.equal(viewportLayout(screen(820, 1180, true)), "tablet");
  assert.equal(viewportLayout(screen(1366, 1024, true)), "desktop");
  assert.equal(viewportLayout(screen(1280, 720, false)), "desktop");
  assert.equal(viewportLayout(screen(900, 480, false)), "tablet");
});

test("the landscape query names orientation, height and a coarse pointer", () => {
  assert.match(PHONE_LANDSCAPE_QUERY, /\(orientation: landscape\)/);
  assert.match(PHONE_LANDSCAPE_QUERY, /\(max-height: 500px\)/);
  assert.match(PHONE_LANDSCAPE_QUERY, /\(pointer: coarse\)/);
});
