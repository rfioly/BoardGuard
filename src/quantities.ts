// BoardGuard nominal-value subset. This is not a full marking-code decoder.
// IEC 60062 context: https://webstore.iec.ch/en/publication/65655
// RKM examples: https://fscdn.rohm.com/en/products/databook/applinote/passive/resistor/common/list_of_nominal_resistance_values_an-e.pdf
// Typed three-digit pF marking examples: https://content.kemet.com/datasheets/F3101_MIL-PRF-11015.pdf
//
// We require the whole Value, and never strip tolerance, power, voltage,
// load capacitance, dielectric, or other qualifiers to infer equivalence.
const si: Readonly<Record<string, number>> = Object.freeze({
  "": 0, p: -12, n: -9, u: -6, "µ": -6, "μ": -6, m: -3,
  k: 3, K: 3, M: 6, G: 9, T: 12,
});
const rkm: Readonly<Record<string, number>> = Object.freeze({
  L: -3, R: 0, K: 3, k: 3, M: 6, G: 9, T: 12,
});

// Value = coefficient * 10^exponent. Keep the coefficient as digits,
// not a float: arbitrarily small observed differences remain differences.
function exact(decimal: string, power: number): string {
  const [whole, fraction = ""] = decimal.split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  return digits.slice(0, end) + "e" + (power - fraction.length + digits.length - end);
}

// Use horizontal spaces between fields. For parity with the legacy parser,
// allow surrounding whitespace while rejecting non-whitespace format controls.
const ws = "[ \\t\\u00a0\\u2009\\u202f]*";
const unsigned = "([0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)";
const ohmUnit = "(?:[ΩΩω]|[oO][hH][mM][sS]?)";
const ohmDecimal = new RegExp("^" + unsigned + ws + "([mkKMGT]?)" + ws + "(?:" + ohmUnit + ")?$");
const milliohmR = new RegExp("^" + unsigned + ws + "mR$");
const rkmNumber = /^([0-9]*)([LRKkMGT])([0-9]*)$/;
const capSi = new RegExp("^" + unsigned + ws + "([pnuµμm]?)F$");
const indSi = new RegExp("^" + unsigned + ws + "([pnuµμm]?)H$");
const freqSi = new RegExp("^" + unsigned + ws + "([mkKMGT]?)[hH][zZ]$");

function unitValue(pattern: RegExp, value: string): string | undefined {
  const m = pattern.exec(value);
  return m ? exact(m[1], si[m[2]]) : undefined;
}
function token(value: string): string | undefined {
  // A hidden direction override or embedded BOM is not an electrical unit.
  return /\p{Cf}/u.test(value) ? undefined : value.trim();
}

export function ohms(value: string): string | undefined {
  const t = token(value);
  if (!t) return undefined;
  const withR = milliohmR.exec(t);
  if (withR) return exact(withR[1], -3);
  const marked = rkmNumber.exec(t);
  if (marked && (marked[1] || marked[3])) {
    return exact(marked[1] + "." + marked[3], rkm[marked[2]]);
  }
  return unitValue(ohmDecimal, t);
}

function farads(value: string): string | undefined {
  const explicit = unitValue(capSi, value);
  if (explicit !== undefined) return explicit;
  // Enabled only in the explicitly typed capacitor Value field, never for
  // generic component IDs, resistor numbers, or inductor markings. Codes
  // with manufacturer-specific 8/9 multipliers are deliberately excluded.
  const code = /^([1-9][0-9])([0-7])$/.exec(value);
  return code ? exact(code[1], Number(code[2]) - 12) : undefined;
}

export function isQuantityKind(kind: string): boolean {
  return kind === "resistor" || kind === "capacitor" || kind === "inductor" ||
    kind === "frequency" || kind === "crystal" || kind === "oscillator";
}

export function normalizeQuantity(kind: string, value: string): string | undefined {
  if (kind === "resistor") return ohms(value);
  const t = token(value);
  if (!t) return undefined;
  if (kind === "capacitor") return farads(t);
  if (kind === "inductor") return unitValue(indSi, t);
  if (kind === "frequency" || kind === "crystal" || kind === "oscillator") return unitValue(freqSi, t);
  return undefined;
}

/**
 * Return undefined when a known electrical nominal value cannot be compared.
 * Generic kinds use exact raw equality; no unit or reference-designator guessing.
 */
export function equivalentValue(kind: string, left: string, right: string): boolean | undefined {
  if (!isQuantityKind(kind)) return left === right;
  const a = normalizeQuantity(kind, left), b = normalizeQuantity(kind, right);
  return a === undefined || b === undefined ? undefined : a === b;
}
