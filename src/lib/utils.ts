import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Compose class names, letting later ones win.
 *
 * `clsx` flattens conditionals; `twMerge` resolves conflicts between Tailwind
 * utilities in the same group, so a caller passing `px-6` overrides a variant's
 * `px-4` instead of both landing in the class list and the cascade deciding by
 * source order. Without it every primitive would need an escape hatch.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
