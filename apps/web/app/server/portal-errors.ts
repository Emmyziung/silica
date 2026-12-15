export type PortalFailure = {
  status: number;
  code: string;
  message: string;
  requestId?: string;
  retryAfter?: string;
  signIn?: "staff" | "parent" | "student";
};

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: PortalFailure };

export function actionData<T>(result: ActionResult<T>): T {
  if (!result.ok) {
    returnToSignIn(result.error);
    throw result.error;
  }
  return result.data;
}

export function returnToSignIn(error: PortalFailure) {
  if (error.signIn && typeof window !== "undefined") window.location.replace("/" + error.signIn + "/sign-in");
}
