import { NextRequest, NextResponse } from "next/server";
import { isPublicReadOnly } from "@/lib/runtime-mode";
import { getJobStatus, subscribeToJob } from "@/runners/orchestrator";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  if (isPublicReadOnly()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { jobId } = await context.params;
  const job = getJobStatus(jobId);
  if (!job) {
    return NextResponse.json({ error: `Job "${jobId}" not found` }, { status: 404 });
  }

  const wantsStream = request.nextUrl.searchParams.get("stream") === "1";
  if (!wantsStream) {
    return NextResponse.json({ job });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      send("snapshot", job);

      if (job.status === "completed" || job.status === "failed") {
        controller.close();
        return;
      }

      const unsubscribe = subscribeToJob(jobId, (evt) => {
        send("telemetry", evt);
        if (evt.type === "job_completed") {
          const latest = getJobStatus(jobId);
          if (latest) send("snapshot", latest);
          unsubscribe();
          controller.close();
        }
      });

      request.signal.addEventListener("abort", () => {
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
