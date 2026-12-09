/**
 * Errors from /api/data that are safe to show the user (bad input, missing
 * page). Anything else is unexpected: the route logs it and returns a plain
 * message, so database details never reach the browser.
 */
export class DataActionError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "DataActionError";
    this.statusCode = statusCode;
  }
}

/** Shown to users when /api/data fails for a reason they cannot fix. */
export const DATA_GENERIC_ERROR = "הפעולה נכשלה. נסו שוב בעוד כמה דקות.";
