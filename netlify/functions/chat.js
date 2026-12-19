/**
 * Netlify Serverless Function: /netlify/functions/chat
 *
 * Acts as a secure middleman between the browser and the Google Gemini API.
 * Keeping this on the server ensures GEMINI_API_KEY is never exposed to users.
 */

const SYSTEM_INSTRUCTION =
  "You are Askly, a friendly, accurate assistant. Answer clearly and concisely.";

const MAX_HISTORY_MESSAGES = 20;
const DEFAULT_MODELS = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash",
];
const GEMINI_MODELS = process.env.GEMINI_MODEL
  ? [process.env.GEMINI_MODEL]
  : DEFAULT_MODELS;

/**
 * Helper to return a consistent JSON response.
 */
function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
    body: JSON.stringify(body),
  };
}

/**
 * Converts our app's message list ({ role: "user" | "assistant", content: "..." })
 * into the format Gemini's generateContent API expects.
 */
function formatMessagesForGemini(messages) {
  const recent = messages.slice(-MAX_HISTORY_MESSAGES);
  const formatted = [];

  for (const msg of recent) {
    if (!msg || typeof msg.content !== "string") continue;
    const text = msg.content.trim();
    if (!text) continue;

    // Gemini expects "user" or "model" as roles.
    const role = msg.role === "assistant" || msg.role === "model" ? "model" : "user";
    formatted.push({
      role,
      parts: [{ text }],
    });
  }

  // Gemini requires the conversation to start with a "user" turn.
  while (formatted.length > 0 && formatted[0].role !== "user") {
    formatted.shift();
  }

  return formatted;
}

exports.handler = async (event) => {
  // Handle browser CORS preflight requests.
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(204, {});
  }

  // Only allow POST requests.
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed. Please use POST." });
  }

  // Read the secret API key from the server environment.
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonResponse(500, {
      error: "Server configuration error: GEMINI_API_KEY is not set.",
    });
  }

  // Parse the JSON body sent from the frontend.
  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid JSON in request body." });
  }

  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return jsonResponse(400, { error: "Please provide a non-empty messages array." });
  }

  const contents = formatMessagesForGemini(payload.messages);
  if (contents.length === 0) {
    return jsonResponse(400, { error: "No valid messages to send to the AI." });
  }

  try {
    let geminiRes;
    let data = null;

    // Try the primary model, and fall back if a model ID returns 404.
    for (const model of GEMINI_MODELS) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      geminiRes = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: SYSTEM_INSTRUCTION }],
          },
          contents,
        }),
      });

      data = await geminiRes.json().catch(() => null);
      if (geminiRes.status !== 404) break;
    }

    if (!geminiRes.ok) {
      // Rate limit from Gemini
      if (geminiRes.status === 429) {
        return jsonResponse(429, {
          error: "Too many requests right now. Please wait a moment and try again.",
        });
      }

      // Auth / bad key / permission errors
      if (geminiRes.status === 400 || geminiRes.status === 401 || geminiRes.status === 403) {
        const apiMsg = data?.error?.message || "Invalid request or API key.";
        return jsonResponse(502, {
          error: `AI service rejected the request (${geminiRes.status}): ${apiMsg}`,
        });
      }

      const apiMsg = data?.error?.message ? `: ${data.error.message}` : ". Please try again.";
      return jsonResponse(502, {
        error: `AI service returned an error (HTTP ${geminiRes.status})${apiMsg}`,
      });
    }

    // Extract the text reply from Gemini's response structure.
    const parts = data?.candidates?.[0]?.content?.parts;
    const reply = Array.isArray(parts)
      ? parts.map((p) => p.text || "").join("").trim()
      : "";

    if (!reply) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      if (finishReason === "SAFETY") {
        return jsonResponse(200, {
          reply: "I can't answer that request due to safety guidelines.",
        });
      }
      return jsonResponse(502, {
        error: "The AI returned an empty response. Please try again.",
      });
    }

    return jsonResponse(200, { reply });
  } catch (err) {
    // Log on the server for debugging, but return only a clean JSON message to the client.
    console.error("Error calling Gemini API:", err?.message || err);
    return jsonResponse(502, {
      error: "Could not connect to the AI service. Please try again.",
    });
  }
};
