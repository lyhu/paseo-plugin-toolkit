import { z } from "zod";

export const paletteModeSchema = z.enum(["vivid", "soft", "high_contrast"]);
export type PaletteMode = z.output<typeof paletteModeSchema>;

export const displayModeSchema = z.enum(["folded", "detailed"]);
export type DisplayMode = z.output<typeof displayModeSchema>;

export const DEFAULT_PALETTE_MODE: PaletteMode = "vivid";
export const DEFAULT_DISPLAY_MODE: DisplayMode = "folded";
