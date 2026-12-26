/**
 * The table of docs/ACCURACY.md. accuracy.test.ts compares the two.
 * "first" is before any of the repositories had been looked at, "now" is after
 * the fixes. null: not measured, or a number that would mislead.
 */
export const MEASURED = { date: "23 December 2026", repositories: 14, files: "1,966" };

export type Share = { precision: number | null; recall: number | null };

export const ACCURACY: { finding: string; against: string; first: Share; now: Share }[] = [
  { finding: "Unused import", against: "pyflakes 4.1.0", first: { precision: 0.904, recall: 0.888 }, now: { precision: 1, recall: 0.87 } },
  { finding: "Unused function", against: "read by hand", first: { precision: 0.097, recall: null }, now: { precision: 0.833, recall: null } },
  { finding: "Command injection, any `subprocess` rule", against: "bandit 1.9.4", first: { precision: 0.98, recall: 0.98 }, now: { precision: 0.981, recall: 0.981 } },
  { finding: "Command injection, shell rules only", against: "bandit", first: { precision: 0.16, recall: 0.889 }, now: { precision: 0.151, recall: 0.889 } },
  { finding: "Unsafe deserialization", against: "bandit", first: { precision: 0.989, recall: 0.979 }, now: { precision: 1, recall: 1 } },
  { finding: "Weak hash", against: "bandit", first: { precision: 0.739, recall: 0.895 }, now: { precision: 0.826, recall: 1 } },
  { finding: "`eval`, `exec`, `compile`", against: "bandit", first: { precision: 0.818, recall: 1 }, now: { precision: 0.818, recall: 1 } },
  { finding: "Function complexity, exact match", against: "radon 6.0.1", first: { precision: null, recall: null }, now: { precision: 0.981, recall: null } },
];
