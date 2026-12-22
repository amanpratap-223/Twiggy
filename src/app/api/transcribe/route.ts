import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Single-shot audio transcription via Gemini (gemini-3.5-transcribe).
 * Eliminates browser Web Speech API duplication, premature cutoffs, and multi-trigger issues.
 */
export async function POST(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Please sign in first." }, { status: 401 });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "NO_TRANSCRIBE_KEY", message: "GEMINI_API_KEY is not configured for voice transcription." },
      { status: 503 }
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "BAD_REQUEST", message: "Expected multipart/form-data with an 'audio' file." }, { status: 400 });
  }

  const file = form.get("audio");
  if (!(file instanceof Blob)) {
    return NextResponse.json({ error: "MISSING_AUDIO", message: "No audio clip provided." }, { status: 400 });
  }

  if (file.size === 0 || file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "INVALID_AUDIO_SIZE", message: "Audio clip is empty or exceeds 10 MB." }, { status: 400 });
  }

  const rawMime = (file.type || "audio/webm").split(";")[0].trim().toLowerCase();
  const mimeType = rawMime === "audio/x-m4a" ? "audio/mp4" : rawMime;
  const buffer = Buffer.from(await file.arrayBuffer());
  const base64Audio = buffer.toString("base64");

  const model = process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-transcribe";

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: "Transcribe the spoken food order exactly in English or Romanized Hinglish. Return ONLY the plain transcript text with no quotes or commentary. If there is no clear speech or only silence, return an empty string.",
                },
                {
                  inlineData: {
                    mimeType,
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
          },
        }),
      }
    );

    if (!resp.ok) {
      const errText = await resp.text();
      return NextResponse.json(
        { error: "TRANSCRIBE_FAILED", message: `Transcription API error (${resp.status})`, details: errText.slice(0, 300) },
        { status: 502 }
      );
    }

    const data = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const transcript = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    return NextResponse.json({ transcript, model });
  } catch (err) {
    return NextResponse.json(
      { error: "TRANSCRIBE_ERROR", message: err instanceof Error ? err.message : "Failed to transcribe audio." },
      { status: 500 }
    );
  }
}

