export type LogLevel = "info" | "warn" | "error" | "debug" | "success";

const PREFIX: Record<LogLevel, string> = {
  info: "[yoink]",
  warn: "[yoink:warn]",
  error: "[yoink:error]",
  debug: "[yoink:debug]",
  success: "[yoink:ok]",
};

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.log(PREFIX.info, message, JSON.stringify(meta));
    } else {
      console.log(PREFIX.info, message);
    }
  },
  success(message: string): void {
    console.log(PREFIX.success, message);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.warn(PREFIX.warn, message, JSON.stringify(meta));
    } else {
      console.warn(PREFIX.warn, message);
    }
  },
  error(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.error(PREFIX.error, message, JSON.stringify(meta));
    } else {
      console.error(PREFIX.error, message);
    }
  },
  debug(message: string, meta?: Record<string, unknown>): void {
    if (process.env.YOINK_DEBUG === "1") {
      if (meta) {
        console.debug(PREFIX.debug, message, JSON.stringify(meta));
      } else {
        console.debug(PREFIX.debug, message);
      }
    }
  },
};
