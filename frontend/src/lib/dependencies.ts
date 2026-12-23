import type { Dependency } from "./types";

/**
 * Whether a dependency is behind its latest release.
 *
 * "unknown" is its own answer. Both versions are needed for a comparison, and
 * either can be missing: a range in the manifest does not say what is
 * installed, and the latest npm release is not looked up at all. Counting
 * those as current claimed a check that never happened (DECISIONS D15).
 */
export function dependencyState(
  dep: Pick<Dependency, "version" | "latestVersion" | "isOutdated">
): "outdated" | "current" | "unknown" {
  if (dep.isOutdated) return "outdated";
  const known = (v: string) => Boolean(v) && !["unknown", "latest", "*"].includes(v);
  return known(dep.version) && known(dep.latestVersion) ? "current" : "unknown";
}
