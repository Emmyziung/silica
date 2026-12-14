import "server-only";
import { read } from "../server/express";
import { pageData } from "../server/session";
import { cardApi } from "./card-api";

export async function readStaffCardLogo(logoId: string | null) {
  if (!logoId) return undefined;
  const { image } = await pageData("staff", () => read<{ image: string }>(cardApi + "/logos/" + encodeURIComponent(logoId)));
  return image;
}
