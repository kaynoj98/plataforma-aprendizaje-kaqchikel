import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../errors/app-error.js";

// Scoped cookie-mutation protection: no Referer/Host fallback or wildcard.
export const requireAssessmentOrigin: RequestHandler = (req, _res, next) => {
  let allowed: string | undefined;
  try {
    const url = new URL(env.WEB_ORIGIN);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
      url.pathname === "/" && !url.search && !url.hash) allowed = url.origin;
  } catch { /* Invalid configuration fails closed. */ }
  if (!allowed || req.get("Origin") !== allowed || req.get("Sec-Fetch-Site") === "cross-site") {
    next(new AppError(403, "CSRF_ORIGIN_DENIED", "El origen de la solicitud no está autorizado."));
    return;
  }
  next();
};
