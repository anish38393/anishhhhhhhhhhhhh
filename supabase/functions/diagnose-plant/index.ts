const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface Body {
  imageBase64?: string;
  mimeType?: string;
  notes?: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { imageBase64, mimeType, notes }: Body = await req.json();
    if (!imageBase64 || !mimeType) {
      return new Response(JSON.stringify({ error: "imageBase64 and mimeType are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
    if (!GEMINI_API_KEY) {
      return new Response(JSON.stringify({ error: "AI service not configured. Set GEMINI_API_KEY in Supabase Edge Function secrets." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const systemPrompt = `You are an expert plant pathologist and horticulturist. Analyze the uploaded plant photo and return a JSON diagnosis. Be honest if the image is not a plant or the picture is unclear. Return ONLY valid JSON in this exact shape and nothing else:

{
  "is_plant": boolean,
  "plant_guess": string | null,
  "healthy": boolean,
  "confidence": "low" | "medium" | "high",
  "disease": { "name": string, "scientific_name": string | null, "summary": string } | null,
  "symptoms": string[],
  "causes": string[],
  "treatment": { "immediate": string[], "ongoing": string[], "organic": string[], "chemical": string[] },
  "prevention": string[],
  "severity": "none" | "mild" | "moderate" | "severe",
  "notes": string
}`;

    const userText = notes?.trim()
      ? `Please diagnose this plant. Additional context from user: ${notes.trim()}`
      : "Please diagnose this plant. Identify any disease, deficiency, or pest issue.";

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: systemPrompt + "\n\n" + userText },
                {
                  inlineData: {
                    mimeType: mimeType,
                    data: imageBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      const status = geminiRes.status === 429 ? 429 : 502;
      return new Response(
        JSON.stringify({
          error: status === 429
            ? "Rate limit reached. Please try again in a moment."
            : `Gemini API error: ${errText}`,
        }),
        { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const data = await geminiRes.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    let diagnosis: unknown;
    try {
      diagnosis = JSON.parse(raw);
    } catch {
      diagnosis = { error: "Could not parse AI response", raw };
    }

    return new Response(JSON.stringify({ diagnosis }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
