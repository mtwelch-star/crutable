exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'GEMINI_API_KEY environment variable is not configured on Netlify.' })
    };
  }

  try {
    const { imageBase64, mimeType } = JSON.parse(event.body || '{}');
    if (!imageBase64) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Missing imageBase64 payload.' }) };
    }

    const prompt = [
      'You are a Master Sommelier and culinary analyst. Inspect this plated dish photo and identify what is on the plate for wine pairing.',
      'Return ONLY a valid JSON object (no markdown fences) with these exact string keys:',
      '{',
      '  "dish_title": "Short appetizing dish title (e.g. Herb-Baked Salmon with Asparagus)",',
      '  "primary_protein": "Main protein or base (e.g. Salmon, Ribeye, Chicken, Pork, Pasta, Vegetarian)",',
      '  "cooking_prep": "Cooking method (e.g. Baked, Pan-Seared, Grilled, Braised, Roasted)",',
      '  "dominant_sauce_fat": "Visible sauce, butter, citrus, glaze, or fat (e.g. Lemon herb butter, Red wine reduction)",',
      '  "flavor_profile": "Key flavor notes (e.g. Citrus, fresh herbs, savory richness)",',
      '  "concierge_dish_summary": "Concise 6-12 word dish description for wine pairing"',
      '}'
    ].join('\n');

    const modelsToTry = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.0-flash', 'gemini-2.5-flash'];
    const payload = {
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: mimeType || 'image/jpeg', data: imageBase64 } }
        ]
      }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json'
      }
    };

    let lastErr = 'Gemini Vision request failed.';
    for (const modelName of modelsToTry) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (resp.status === 404 || resp.status === 503 || resp.status === 500) {
        const errJson = await resp.json().catch(() => ({}));
        lastErr = errJson?.error?.message || `HTTP ${resp.status}`;
        continue;
      }

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        const msg = errJson?.error?.message || `HTTP ${resp.status}`;
        return { statusCode: resp.status, body: JSON.stringify({ error: msg }) };
      }

      const data = await resp.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => p && typeof p.text === 'string' && !p.thought)
        || parts.find((p) => p && typeof p.text === 'string');
      const rawText = textPart ? textPart.text : '';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();

      if (!cleaned) {
        lastErr = 'Gemini Vision returned empty response.';
        continue;
      }

      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: cleaned
      };
    }

    return { statusCode: 502, body: JSON.stringify({ error: lastErr }) };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message || 'Server error analyzing meal photo.' })
    };
  }
};
Also make sure netlify.toml is in your root folder (right next to index.html):
[build]
  publish = "."
  functions = "netlify/functions"
