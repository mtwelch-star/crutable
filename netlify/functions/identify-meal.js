exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Method Not Allowed' })
    };
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GEMINI_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'GEMINI_API_KEY environment variable is not configured on Netlify.' })
    };
  }

  try {
    const { imageBase64, mimeType } = JSON.parse(event.body || '{}');
    if (!imageBase64) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Missing imageBase64 payload.' })
      };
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

    const modelsToTry = ['gemini-3.5-flash', 'gemini-3.5', 'gemini-3.8-flash'];

    const callGemini = async (modelName, useThinkingZero) => {
      const generationConfig = {
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json'
      };
      if (useThinkingZero) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const payload = {
        contents: [{
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType || 'image/jpeg', data: imageBase64 } }
          ]
        }],
        generationConfig
      };

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 22000);

      try {
        return await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timeoutId);
      }
    };

    let lastErr = 'Gemini Vision request failed.';
    for (const modelName of modelsToTry) {
      let resp = await callGemini(modelName, true);

      if (resp.status === 400) {
        const errJson = await resp.json().catch(() => ({}));
        const msg = (errJson && errJson.error && errJson.error.message) ? errJson.error.message : '';
        if (/thinking/i.test(msg)) {
          resp = await callGemini(modelName, false);
        } else {
          return {
            statusCode: 400,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error: msg || 'HTTP 400' })
          };
        }
      }

      if (resp.status === 404 || resp.status === 503 || resp.status === 500) {
        const errJson = await resp.json().catch(() => ({}));
        lastErr = (errJson && errJson.error && errJson.error.message) ? errJson.error.message : `HTTP ${resp.status}`;
        continue;
      }

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        const msg = (errJson && errJson.error && errJson.error.message) ? errJson.error.message : `HTTP ${resp.status}`;
        return {
          statusCode: resp.status,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: msg })
        };
      }

      const data = await resp.json();
      const firstCandidate = (data && Array.isArray(data.candidates) && data.candidates.length > 0)
        ? data.candidates[0]
        : null;
      const parts = (firstCandidate && firstCandidate.content && Array.isArray(firstCandidate.content.parts))
        ? firstCandidate.content.parts
        : [];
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

    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: lastErr })
    };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    return {
      statusCode: isAbort ? 504 : 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: isAbort ? 'Gemini Vision request timed out after 22s.' : (err.message || 'Server error analyzing meal photo.') })
    };
  }
};
