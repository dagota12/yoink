import { z } from "zod";

export const SCHEMA_VERSION = "0.1.0";
export const GENERATOR_VERSION = "0.1.1";

export const ViewportNameSchema = z.enum(["desktop", "tablet", "mobile"]);
export type ViewportName = z.infer<typeof ViewportNameSchema>;

export const ViewportConfigSchema = z.object({
  name: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ViewportConfig = z.infer<typeof ViewportConfigSchema>;

export const DEFAULT_VIEWPORTS: Record<ViewportName, ViewportConfig> = {
  desktop: { name: "desktop", width: 1440, height: 900 },
  tablet: { name: "tablet", width: 768, height: 1024 },
  mobile: { name: "mobile", width: 390, height: 844 },
};
