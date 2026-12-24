import type { StorageBasis, Zone } from "@/db/schema";

export const ZONES: { value: Zone; label: string }[] = [
  { value: "frozen", label: "Frozen" },
  { value: "cooler", label: "Cooler" },
  { value: "dry", label: "Dry" },
];
export const zoneLabel = (z: Zone) => ZONES.find((x) => x.value === z)!.label;

export const BASES: { value: StorageBasis; label: string; explain: string }[] = [
  { value: "anniversary", label: "Anniversary", explain: "A month on arrival, then on the same date each month" },
  { value: "split_month", label: "Split month", explain: "Full month if in by the 15th, half after, then full on each 1st" },
  { value: "daily", label: "Daily", explain: "Days in the building, billed when the month ends or the pallet leaves" },
];
export const basisLabel = (b: StorageBasis) => BASES.find((x) => x.value === b)!.label;

/** Codes the system posts by itself. Everything else is a service the dock can add. */
export const BUILT_IN = [
  { code: "storage_frozen", name: "Storage, frozen", unit: "pallet" },
  { code: "storage_cooler", name: "Storage, cooler", unit: "pallet" },
  { code: "storage_dry", name: "Storage, dry", unit: "pallet" },
  { code: "handling_in", name: "Handling in", unit: "pallet" },
  { code: "handling_out", name: "Handling out, full pallet", unit: "pallet" },
  { code: "case_pick", name: "Case pick", unit: "case" },
] as const;
export const MINIMUM = { code: "minimum", name: "Monthly minimum" };
export const CREDIT = { code: "credit", name: "Credit" };
