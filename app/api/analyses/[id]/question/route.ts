import { auth } from "@clerk/nextjs/server";
import { answerRepositoryQuestion } from "@/lib/analysis/answer-question";
import { questionResponse } from "@/lib/qa/transport";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return questionResponse(request, id, async () => {
    const session = await auth();
    return Boolean(session.userId && session.orgId);
  }, answerRepositoryQuestion);
}
