import type { Response } from "express";

export function protectAuthenticationResponse(response: Response): void {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
}
