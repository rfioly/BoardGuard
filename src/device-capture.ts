// Compare only explicit observed properties; no inference from labels or datasheets.
export const ratingKeys=["Voltage","Rated Voltage","Tolerance","Power","Rated Power","Dielectric","Temperature Coefficient"] as const;
export type Ratings = Partial<Record<typeof ratingKeys[number],string|null>>;
const isRatings=(v:unknown):v is Ratings=>obj(v)&&Object.keys(v).every(k=>
 (ratingKeys as readonly string[]).includes(k)&&text(v[k]));
/** Stable observed data, not a fabrication BOM, library lookup or pin proof. */
export type DeviceObservation = {
  name:string|null; addIntoPcb:boolean|null;
  /** Stable library/footprint reference, not a footprint name. */
  footprint:string|null;
  footprintName:string|null;
  deviceUuid:string|null; deviceLibraryUuid:string|null;
  uniqueId:string|null; subPartName:string|null;
  valuePresent:boolean; ratings:Ratings;
};
export type PageObservation = {
  title:string|null; schematicName:string|null; issues:string[];
};

const deviceFields = ["name","addIntoPcb","footprint","footprintName","deviceUuid",
  "deviceLibraryUuid","uniqueId","subPartName","valuePresent","ratings"] as const;
const obj = (x:unknown): x is Record<string,unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const text = (x:unknown,max=2048): x is string|null => x === null || typeof x === "string" && x.length <= max;
export const captureIssue = (x:unknown):x is string =>
  typeof x === "string" && (/^(unsupported-component|unsupported-project-item):[A-Za-z0-9 _.-]{1,80}$/.test(x) ||
    ["unproven-empty-page","inventory-cross-check","unreadable-component-type","unreadable-value"].includes(x));
export const isPageObservation = (x:unknown):x is PageObservation => obj(x) &&
  text(x.title,512) && text(x.schematicName,512) && Array.isArray(x.issues) && x.issues.length <= 128 &&
  x.issues.every(captureIssue) && new Set(x.issues).size === x.issues.length;
export function isDeviceObservation(x:unknown):x is DeviceObservation {
  if (!obj(x) || Object.keys(x).length !== deviceFields.length ||
      !deviceFields.every(k => Object.hasOwn(x,k))) return false;
  return deviceFields.every(k => k === "valuePresent" ? typeof x[k] === "boolean"
    : k === "addIntoPcb" ? x[k] === null || typeof x[k] === "boolean" : k==="ratings"?isRatings(x[k]):text(x[k])) &&
    (x.deviceUuid === null) === (x.deviceLibraryUuid === null) &&
    (x.deviceUuid === "") === (x.deviceLibraryUuid === "");
}
export const deviceProjection = (x?:DeviceObservation) => x ? deviceFields.map(k=>k==="ratings"?ratingKeys.map(key=>[Object.hasOwn(x.ratings,key),x.ratings[key]??null]):x[k]) : null;

/** Identify narrow R/C/L naming conventions, not unverified catalog types. */
export function deviceAwareKind(ref:string):"resistor"|"capacitor"|"inductor"|"part" {
  const m=/^(?:CH[0-9]+_)?([RCL])[0-9]+(?:[A-Z]|_[0-9]+)?$/i.exec(ref);
  switch (m?.[1].toUpperCase()) {
    case "R": return "resistor";
    case "C": return "capacitor";
    case "L": return "inductor";
    default: return "part";
  }
}
