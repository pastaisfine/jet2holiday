import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  handleCors,
  jsonResponse,
  requireAuth,
} from "../_shared/auth.ts";
import {
  callGemini,
  compactJson,
  GeminiUnavailableError,
  stripJsonFence,
} from "../_shared/gemini.ts";

const CATEGORIES = [
  "food",
  "culture",
  "nature",
  "shopping",
  "nightlife",
  "wellness",
] as const;

type Swipe = {
  card_name?: string;
  direction?: string;
  category?: string | null;
};

type Profile = {
  username?: string;
  rhythm?: string;
  density?: string;
  dining?: string;
  foodBudget?: string;
  dietary?: string[];
  preferenceNote?: string;
  travelStyle?: string;
};

type PreferenceSummary = {
  styleName: string;
  tagline: string;
  interests: string[];
  dislikes: string[];
  pace: string;
  diningPreference: string;
  budgetPreference: string;
  dietaryConstraints: string[];
  priorities: string[];
  constraints: string[];
  reasoningInsights: string[];
};

const PREFERENCE_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    styleName: { type: "STRING" },
    tagline: { type: "STRING" },
    interests: { type: "ARRAY", items: { type: "STRING" } },
    dislikes: { type: "ARRAY", items: { type: "STRING" } },
    pace: { type: "STRING" },
    diningPreference: { type: "STRING" },
    budgetPreference: { type: "STRING" },
    dietaryConstraints: { type: "ARRAY", items: { type: "STRING" } },
    priorities: { type: "ARRAY", items: { type: "STRING" } },
    constraints: { type: "ARRAY", items: { type: "STRING" } },
    reasoningInsights: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: [
    "styleName",
    "tagline",
    "interests",
    "dislikes",
    "pace",
    "diningPreference",
    "budgetPreference",
    "dietaryConstraints",
    "priorities",
    "constraints",
    "reasoningInsights",
  ],
};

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

  // Require verified Supabase JWT so unauthenticated callers cannot spend Gemini quota.
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  let body: {
    profile?: Profile;
    initialPreferences?: Record<string, unknown>;
    destination?: string;
    swipes?: Swipe[];
  };

  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  try {
    const profile = body?.profile ?? {};
    const initialPreferences = body?.initialPreferences ?? {};
    const destination = body?.destination || "unknown destination";
    const swipes = Array.isArray(body?.swipes) ? body.swipes : [];

    if (
      swipes.length === 0 &&
      Object.keys(initialPreferences).length === 0
    ) {
      return jsonResponse({ error: "No preference data was provided." }, 400);
    }

    const normalizedSwipes = swipes
      .filter((swipe) => swipe && typeof swipe === "object")
      .map((swipe) => ({
        card_name:
          typeof swipe.card_name === "string" ? swipe.card_name.trim() : "",
        direction:
          swipe.direction === "like" || swipe.direction === "skip"
            ? swipe.direction
            : "unknown",
        category: CATEGORIES.includes(
          swipe.category as (typeof CATEGORIES)[number],
        )
          ? swipe.category
          : null,
      }))
      .filter((swipe) => swipe.card_name.length > 0);

    const categoryTally = CATEGORIES.map((category) => {
      const matching = normalizedSwipes.filter(
        (swipe) => swipe.category === category,
      );
      return {
        category,
        likes: matching.filter((swipe) => swipe.direction === "like").length,
        skips: matching.filter((swipe) => swipe.direction === "skip").length,
      };
    }).filter((row) => row.likes > 0 || row.skips > 0);

    const uncategorizedCount = normalizedSwipes.filter(
      (swipe) => swipe.category === null,
    ).length;

    const systemInstruction = `You are the Preference Agent for a group travel planning application.

Your job is to analyse ONE traveller's:
1. profile preferences,
2. initial travel preferences,
3. swipe decisions and the categories behind them.

Identify the traveller's actual travel interests, dislikes, priorities, preferences and constraints.
You MUST return exactly one JSON object matching the schema.
Create a memorable 2–4 word travel style title summarising this person's travel personality.

Rules:
- Use evidence from both the initial preferences and the category breakdown of the swipe decisions.
- A single swipe is a weak signal; the categories behind them are stronger.
- styleName should be a memorable 2–4 word travel identity.
- tagline should be a one-sentence description explaining why this style fits the traveller.
- Repeated patterns should have more weight than a single swipe.
- Distinguish preferences from hard constraints.
- Do not invent preferences that are unsupported by the input.
- Keep each array concise and useful for downstream group planning.
- "constraints" should contain genuine limitations such as dietary restrictions, budget limits or strong activity exclusions.
- "priorities" should contain things the traveller values when making trade-offs.
- "reasoningInsights" should contain short evidence-based observations.

Using the category evidence:
- The category tally is precomputed and exact. Trust those numbers over your own reading of the swipe list, and quote them when you cite a pattern.
- A category where every swipe was a skip or every swipe was a like is a strong signal. A split category or single swipe is weak evidence.
- "food" and "nightlife" are broad: say what the evidence covers unless the count genuinely supports the broader claim.
- Swipes with no category are missing data, not evidence of anything.
- Put category findings to work in "dislikes", "interests" or "priorities" backed by their counts.

Naming the traveller:
- styleName may only name a category the tally shows at least one LIKE for.
- Prefer the categories with the most likes. If the tally is empty, name no category at all.`;

    const userPrompt = `Destination:${destination}
Profile:${compactJson(profile)}
InitialPreferences:${compactJson(initialPreferences)}
Swipes:${compactJson(normalizedSwipes)}
CategoryTally:${compactJson(categoryTally)}
Uncategorized:${uncategorizedCount}/${normalizedSwipes.length}
Analyse this traveller's preferences and return the required JSON object.`;

    const geminiResult = await callGemini({
      apiKey: GEMINI_API_KEY,
      systemInstruction,
      prompt: userPrompt,
      temperature: 0.2,
      maxOutputTokens: 4096,
      responseSchema: PREFERENCE_RESPONSE_SCHEMA,
      logPrefix: "[Preference Agent]",
    });

    const parsed = JSON.parse(stripJsonFence(geminiResult.text)) as Partial<PreferenceSummary>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ error: "Gemini returned invalid summary JSON" }, 502);
    }

    const toStringArray = (value: unknown): string[] => {
      if (!Array.isArray(value)) return [];
      return value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 10);
    };

    const summary: PreferenceSummary = {
      styleName:
        typeof parsed.styleName === "string"
          ? parsed.styleName.trim()
          : "Curious Explorer",
      tagline:
        typeof parsed.tagline === "string"
          ? parsed.tagline.trim()
          : "Your travel personality is inferred from your preferences and swipe decisions.",
      interests: toStringArray(parsed.interests),
      dislikes: toStringArray(parsed.dislikes),
      pace: typeof parsed.pace === "string" ? parsed.pace.trim() : "",
      diningPreference:
        typeof parsed.diningPreference === "string"
          ? parsed.diningPreference.trim()
          : "",
      budgetPreference:
        typeof parsed.budgetPreference === "string"
          ? parsed.budgetPreference.trim()
          : "",
      dietaryConstraints: toStringArray(parsed.dietaryConstraints),
      priorities: toStringArray(parsed.priorities),
      constraints: toStringArray(parsed.constraints),
      reasoningInsights: toStringArray(parsed.reasoningInsights),
    };

    return jsonResponse({
      summary,
      metadata: {
        destination,
        swipeCount: normalizedSwipes.length,
        categoryTally,
        uncategorizedCount,
      },
    });
  } catch (err) {
    console.error("Preference Agent error:", err);
    if (err instanceof GeminiUnavailableError) {
      return jsonResponse({ error: err.message }, 502);
    }
    return jsonResponse(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});