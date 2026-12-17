import test from "node:test";
import assert from "node:assert/strict";
import {equivalentValue as equal, isQuantityKind, normalizeQuantity, ohms} from "../src/quantities.ts";

test("RKM notation and explicit ohm units normalize without rounding", () => {
  for (const [from, to] of [
    ["0R", "0Ω"], ["0R0", "0 Ohms"], ["10R", "10Ω"], ["100R", "100ohms"],
    ["4R7", "4.7 Ω"], ["4K7", "4700Ω"], ["4k7", "4.7 kΩ"], ["1M5", "1500kΩ"],
    ["R01", "0.01Ω"], ["100mR", "0.1Ω"], ["100L", ".1Ω"],
    [".1k", "100Ω"], ["10kω", "0.01MΩ"], ["1G2", "1.2 GΩ"], ["1T", "1TΩ"],
    ["0001000.000", "1K0"], ["1\u202fkΩ", "1000Ω"],
  ]) {
    assert.notEqual(ohms(from), undefined, from);
    assert.equal(equal("resistor", from, to), true, from + " vs " + to);
  }
  assert.equal(ohms("10kΩ"), "1e4");
  assert.equal(ohms("00.00"), "0");
  assert.equal(equal("resistor", "1mΩ", "1MΩ"), false);
  assert.equal(equal("resistor", "1kΩ", "1kΩ"), true);
  assert.equal(equal("resistor", "10.000000000000001kΩ", "10kΩ"), false);
  assert.equal(equal("resistor", "10000000000000000000000000000000000001Ω", "10000000000000000000000000000000000000Ω"), false);
});

test("capacitor, inductor and frequency normalization requires a known quantity kind", () => {
  assert.equal(equal("capacitor", "0.1uF", "100nF"), true);
  assert.equal(equal("capacitor", "104", "100nF"), true);
  assert.equal(equal("capacitor", "105", "1μF"), true);
  assert.equal(equal("capacitor", ".0001 mF", "0.1µF"), true);
  assert.equal(equal("capacitor", "100000.00000001pF", "100nF"), false);
  assert.equal(equal("inductor", "4.7uH", "4.7μH"), true);
  assert.equal(equal("inductor", "4.7uH", "4700nH"), true);
  assert.equal(equal("crystal", "12 MHz", "12000kHz"), true);
  assert.equal(equal("frequency", "1 GHz", "1000000000Hz"), true);
  assert.equal(equal("oscillator", "12mHz", "12MHz"), false);
  assert.equal(equal("inductor", "104", "100nH"), undefined);
  assert.equal(equal("resistor", "104", "100nF"), undefined);
  assert.equal(equal("component", "104", "100nF"), false);
  assert.equal(equal("component", "AMS1117-3.3", "AMS1117-3.3"), true);
  assert.equal(isQuantityKind("component"), false);
  assert.equal(isQuantityKind("capacitor"), true);
  assert.equal(normalizeQuantity("resistor", "104"), "104e0");
});

test("ambiguous syntax and qualifiers never compare as verified values", () => {
  for (const v of ["???", "", "R", "K", "10kΩ garbage", "10kΩ 1%", "10kΩ 5%",
    "10kΩ ±1%", "10kΩ 1/4W", "10kΩ\n12kΩ", "4K7Ω", "1m5", "1e3",
    "-1kΩ", "+1kΩ", "4,7kΩ", "4.7.0kΩ", "1\u202ekΩ", "\ufeff1kΩ"]) {
    assert.equal(ohms(v), undefined, v);
    assert.equal(equal("resistor", "10kΩ", v), undefined, v);
  }
  for (const v of ["104K", "100nF X7R", "100nF 50V", "108", "919", "004", "100", ".1"]) {
    if (v === "100") {
      assert.equal(equal("capacitor", v, "10pF"), true);
    } else {
      assert.equal(equal("capacitor", v, "100nF"), undefined, v);
    }
  }
  assert.equal(equal("resistor", "10kΩ 1%", "10kΩ 5%"), undefined);
  assert.equal(equal("oscillator", "16MHz 10ppm", "16MHz 20ppm"), undefined);
  assert.equal(equal("inductor", "4.7uF", "4.7uH"), undefined);
  assert.equal(equal("frequency", "16", "16MHz"), undefined);
});
