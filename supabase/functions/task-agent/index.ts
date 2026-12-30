import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  corsHeaders,
  handleCors,
  jsonResponse,
  requireAuth,
} from "../_shared/auth.ts";
import {
  callGemini,
  stripJsonFence,
  type GeminiPart,
} from "../_shared/gemini.ts";

/**
 * Turns a member's free-text (or voice audio) "what's still to do" into a
 * draft task list.
 *
 * The draft is a suggestion, never a write: the client shows it for review and
 * commits it as trip_tasks rows itself, under the member's own session.
 */

const MAX_TASKS = 5;

type Member = { username: string };
type DraftTask = { title: string; description: string; assignee: string | null };

const TASK_ARRAY_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      description: { type: "STRING" },
      assignee: { type: "STRING", nullable: true },
    },
    required: ["title", "description"],
  },
};

const VOICE_TASK_SCHEMA = {
  type: "OBJECT",
  properties: {
    transcript: { type: "STRING" },
    tasks: TASK_ARRAY_SCHEMA,
  },
  required: ["transcript", "tasks"],
};

function sanitizeTasks(
  arr: unknown[],
  rosterNames: Set<string>,
): DraftTask[] {
  return arr
    .filter((t): t is Record<string, unknown> => {
      if (typeof t !== "object" || t === null) return false;
      const rec = t as Record<string, unknown>;
      return typeof rec.title === "string" && rec.title.trim().length > 0;
    })
    .map((t) => {
      const raw = typeof t.assignee === "string" ? t.assignee.trim() : "";
      return {
        title: String(t.title).trim(),
        description: typeof t.description === "string" ? t.description.trim() : "",
        assignee: raw && rosterNames.has(raw.toLowerCase()) ? raw : null,
      };
    })
    .slice(0, MAX_TASKS);
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  if (!GEMINI_API_KEY) {
    return jsonResponse(
      { error: "GEMINI_API_KEY is not configured on this server" },
      500,
    );
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return jsonResponse({ error: "Supabase credentials not configured" }, 500);
  }

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const { userId, jwt } = auth;

  let body: {
    message?: string;
    audioBase64?: string;
    audioMimeType?: string;
    stream?: boolean;
    tripContext?: {
      tripId?: string;
      destination?: string;
      self?: string;
      members?: Member[];
    };
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const audioBase64 =
    typeof body?.audioBase64 === "string" ? body.audioBase64.trim() : "";
  const audioMimeType =
    typeof body?.audioMimeType === "string" && body.audioMimeType.trim()
      ? body.audioMimeType.trim()
      : "audio/webm";
  const isVoiceMode = audioBase64.length > 0;

  if (!message && !isVoiceMode) {
    return jsonResponse(
      { error: "message or audioBase64 is required" },
      400,
    );
  }

  const tripContext = body?.tripContext ?? {};
  const tripId = typeof tripContext.tripId === "string" ? tripContext.tripId.trim() : "";
  const destination =
    typeof tripContext.destination === "string" && tripContext.destination.trim()
      ? tripContext.destination.trim()
      : "their destination";
  const self = typeof tripContext.self === "string" ? tripContext.self.trim() : "";
  const claimedMembers: Member[] = Array.isArray(tripContext.members)
    ? tripContext.members
    : [];

  // Membership check before spending Gemini quota.
  let members: Member[] = [];
  if (tripId) {
    let rows: { user_id: string; profiles: { username: string } | null }[] | null =
      null;
    try {
      const membersRes = await fetch(
        `${SUPABASE_URL}/rest/v1/trip_members?trip_id=eq.${encodeURIComponent(tripId)}` +
          `&select=user_id,profiles:user_id(username)`,
        { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${jwt}` } },
      );
      if (membersRes.ok) rows = await membersRes.json();
    } catch {
      // Treated as unconfirmed -> denied below.
    }

    const isMember = (rows || []).some((r) => r.user_id === userId);
    if (!isMember) {
      return jsonResponse({ error: "You are not a member of this trip." }, 403);
    }
    members = (rows || [])
      .map((r) => ({ username: r.profiles?.username || "" }))
      .filter((m) => m.username);
  }

  const roster =
    members.length > 0
      ? members
      : claimedMembers.filter(
          (m) => typeof m?.username === "string" && m.username.trim().length > 0,
        );
  const rosterNames = new Set(roster.map((m) => m.username.trim().toLowerCase()));

  const rosterLine =
    roster.length > 0
      ? `People on this trip: ${roster.map((m) => m.username).join(", ")}`
      : "The roster of people on this trip was not supplied.";
  const whoIsAsking = self ? `${self} is writing.` : "";

  const runExtraction = async (onLog?: (msg: string) => void) => {
    onLog?.("Initializing task parsing...");
    onLog?.(`Using destination context: ${destination}`);

    const systemInstruction = isVoiceMode
      ? `You are a travel task extractor for a group trip planning app.
Listen to the audio recording from a trip group member, transcribe it accurately into "transcript", and extract up to ${MAX_TASKS} actionable tasks into "tasks".
Output JSON object: {"transcript":"...","tasks":[{"title":"Short action phrase","description":"One sentence of context","assignee":null}]}
Rules:
- Always return valid JSON matching the schema. Never return an empty tasks array if the audio mentions something unbooked or unresolved.
- "assignee" must be either null or EXACTLY one of the usernames listed below, spelled the same way. Leave it null unless someone is clearly named.
${rosterLine}
${whoIsAsking}`
      : `You are a travel task extractor for a group trip planning app.
Your ONLY job: read a message from a trip group member and return a JSON array of tasks.
You MUST always return a JSON array. Never return empty if the message clearly mentions something unbooked or unresolved.
Output format: [{"title":"Short action phrase","description":"One sentence of context","assignee":null}]
Rules: max ${MAX_TASKS} tasks, no prose, no markdown, no code fences — just the raw JSON array.
"assignee" must be either null or EXACTLY one of the usernames listed below, spelled the same way. Never invent a name, never use a first name that is not listed, never assign a task to the person who is not mentioned. Leave it null unless the message clearly names someone who should do it.
${rosterLine}
${whoIsAsking}`;

    const parts: GeminiPart[] = isVoiceMode
      ? [
          { inline_data: { mime_type: audioMimeType, data: audioBase64 } },
          {
            text: `Trip destination: ${destination}\n${message ? `Additional note: "${message}"\n` : ""}Transcribe the audio and extract all unbooked/unresolved travel tasks as JSON now.`,
          },
        ]
      : [
          {
            text: `Trip destination: ${destination}

Member's message: "${message}"

The message above mentions things that haven't been done yet. Extract each one as a task.
Examples of tasks to extract:
- "hotel/accommodation not booked" → {"title":"Book accommodation","description":"Research and book a hotel for the group.","assignee":null}
- "flights not booked" → {"title":"Book flights","description":"Find and book return flights for all members.","assignee":null}
- "sort out food spots" → {"title":"Research food spots","description":"Find recommended restaurants and food spots to visit.","assignee":null}

Return the JSON array now:`,
          },
        ];

    onLog?.(
      isVoiceMode
        ? "Transcribing voice note and extracting tasks in one Gemini call..."
        : "Calling Gemini API...",
    );

    const result = await callGemini({
      apiKey: GEMINI_API_KEY,
      systemInstruction,
      parts,
      temperature: 0.1,
      maxOutputTokens: 2048,
      responseSchema: isVoiceMode ? VOICE_TASK_SCHEMA : TASK_ARRAY_SCHEMA,
      logPrefix: "[task-agent]",
    });

    onLog?.(`Received structured response from ${result.model}.`);

    const parsed = JSON.parse(stripJsonFence(result.text));
    if (isVoiceMode) {
      const rec = (parsed && typeof parsed === "object" ? parsed : {}) as Record<
        string,
        unknown
      >;
      const transcript =
        typeof rec.transcript === "string" ? rec.transcript.trim() : "";
      const tasks = Array.isArray(rec.tasks)
        ? sanitizeTasks(rec.tasks, rosterNames)
        : [];
      onLog?.(`Parsed ${tasks.length} tasks successfully.`);
      return { transcript, tasks };
    }

    const tasks = Array.isArray(parsed)
      ? sanitizeTasks(parsed, rosterNames)
      : [];
    onLog?.(`Parsed ${tasks.length} tasks successfully.`);
    return { transcript: undefined as string | undefined, tasks };
  };

  // Support plain JSON response when explicitly requested (e.g. voice-to-tasks
  // clients), while keeping SSE streaming as the default for full backwards
  // compatibility with src/services/taskAgent.js.
  const wantsJson =
    body?.stream === false ||
    (req.headers.get("Accept") || "").includes("application/json") &&
      !(req.headers.get("Accept") || "").includes("text/event-stream");

  if (wantsJson) {
    try {
      const { transcript, tasks } = await runExtraction();
      return jsonResponse(
        transcript !== undefined ? { transcript, tasks } : { tasks },
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : String(err) },
        502,
      );
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const sendLog = (msg: string) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: "log", message: msg })}\n\n`),
        );
      };
      const sendResult = (tasks: DraftTask[], transcript?: string) => {
        const payload: Record<string, unknown> = { type: "result", tasks };
        if (transcript !== undefined) payload.transcript = transcript;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      const sendError = (err: string) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: "error", error: err })}\n\n`),
        );
      };

      try {
        const { transcript, tasks } = await runExtraction(sendLog);
        sendResult(tasks, transcript);
      } catch (err) {
        sendError(err instanceof Error ? err.message : String(err));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...corsHeaders,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
});