import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Merges conditional Tailwind CSS class names cleanly, resolving utility conflicts
 * in favor of the rightmost class.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
