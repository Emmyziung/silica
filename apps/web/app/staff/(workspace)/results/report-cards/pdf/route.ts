import { cardApi, cardStudentPath, type CardBatch, type IssuedCard } from "../../../../../report-cards/card-api";
import { reportCardPdfResponse } from "../../../../../report-cards/card-pdf-download";
import { invalid, uuid } from "../../../../../server/action-support";
import { read } from "../../../../../server/express";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const batchId = query.get("batch");
  return reportCardPdfResponse(batchId ? "class-report-cards.pdf" : "student-report-card.pdf", async () => {
    let cards: IssuedCard[];
    if (batchId) {
      ({ cards } = await read<CardBatch>(cardApi + "/batches/" + uuid(batchId) + "?download=pdf"));
    } else {
      const version = query.get("version");
      if (!version || !/^[1-9]\d{0,9}$/u.test(version)) invalid("Choose an issued report card version.");
      const path = cardStudentPath(uuid(query.get("term")), uuid(query.get("classId")), uuid(query.get("enrollment")));
      cards = [await read<IssuedCard>(path + "/versions/" + version + "?download=pdf")];
    }
    const logoIds = new Set(cards.flatMap(({ snapshot: { school: { logoId } } }) => logoId ? [logoId] : []));
    const logos = new Map(await Promise.all([...logoIds].map(async (id) => {
      const { image } = await read<{ image: string }>(cardApi + "/logos/" + id);
      return [id, image] as const;
    })));
    return cards.map((card) => ({ ...card, logo: logos.get(card.snapshot.school.logoId ?? "") }));
  });
}
