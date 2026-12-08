require('dotenv').config();
const path = require('path');
const express = require('express');
const { VALID_PLACES, initDb, listItems, createItem, updateItem, deleteItem } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function validateItemPayload(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const quantity = typeof body.quantity === 'string' ? body.quantity.trim() : '';
  const storage_place = typeof body.storage_place === 'string' ? body.storage_place.trim().toLowerCase() : '';
  const expiry_date = typeof body.expiry_date === 'string' ? body.expiry_date.trim() : '';

  if (!name || name.length > 80) {
    return { error: 'Please enter an item name (up to 80 characters).' };
  }
  if (!quantity || quantity.length > 50) {
    return { error: 'Please enter a quantity (up to 50 characters).' };
  }
  if (!VALID_PLACES.has(storage_place)) {
    return { error: 'Storage place must be fridge, freezer, or pantry.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry_date)) {
    return { error: 'Expiry date must be in YYYY-MM-DD format.' };
  }
  const [y, m, d] = expiry_date.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    return { error: 'Please enter a valid calendar date.' };
  }

  return { data: { name, quantity, storage_place, expiry_date } };
}

function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseJsonFromAi(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  if (
    !parsed ||
    typeof parsed.title !== 'string' ||
    !Array.isArray(parsed.ingredients) ||
    !Array.isArray(parsed.steps)
  ) {
    throw new Error('AI response did not match expected recipe structure.');
  }
  return {
    title: parsed.title.trim(),
    ingredients: parsed.ingredients.map((s) => String(s).trim()).filter(Boolean),
    steps: parsed.steps.map((s) => String(s).trim()).filter(Boolean)
  };
}

async function generateRecipeWithGemini(items) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const itemLines = items
    .map((i) => `- ${i.name} (${i.quantity}, in ${i.storage_place}, expires ${i.expiry_date})`)
    .join('\n');

  const prompt = [
    'You are a practical shared-kitchen home cook.',
    'Create ONE simple, tasty, realistic recipe that prioritizes these items closest to expiring:',
    itemLines,
    'You may assume basic pantry staples (salt, pepper, cooking oil, water, garlic).',
    'Return ONLY valid JSON matching this exact schema:',
    '{"title": "string", "ingredients": ["string"], "steps": ["string"]}',
    'Keep steps short and easy to follow on a phone (4 to 6 steps max).'
  ].join('\n\n');

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.7,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errBody.slice(0, 200)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('No recipe text returned from Gemini.');
  }
  return parseJsonFromAi(text);
}

async function generateRecipeWithOpenAI(items) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL || 'gpt-6-luna';

  const itemLines = items
    .map((i) => `- ${i.name} (${i.quantity}, in ${i.storage_place}, expires ${i.expiry_date})`)
    .join('\n');

  const prompt = [
    'You are a practical shared-kitchen home cook.',
    'Create ONE simple, tasty, realistic recipe that prioritizes these items closest to expiring:',
    itemLines,
    'You may assume basic pantry staples (salt, pepper, cooking oil, water, garlic).',
    'Return ONLY valid JSON with keys: "title" (string), "ingredients" (array of strings), "steps" (4 to 6 short strings).'
  ].join('\n\n');

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You output strictly valid JSON recipes.' },
        { role: 'user', content: prompt }
      ]
    })
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`OpenAI API error (${response.status}): ${errBody.slice(0, 200)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('No recipe text returned from OpenAI.');
  }
  return parseJsonFromAi(text);
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/items', async (req, res, next) => {
  try {
    const items = await listItems();
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

app.post('/api/items', async (req, res, next) => {
  try {
    const { data, error } = validateItemPayload(req.body || {});
    if (error) return res.status(400).json({ error });
    const item = await createItem(data);
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
});

app.put('/api/items/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid item ID.' });
    }
    const { data, error } = validateItemPayload(req.body || {});
    if (error) return res.status(400).json({ error });
    const item = await updateItem(id, data);
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/items/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid item ID.' });
    }
    const deleted = await deleteItem(id);
    if (!deleted) return res.status(404).json({ error: 'Item not found.' });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/items/export', async (req, res, next) => {
  try {
    const items = await listItems();
    const today = new Date().toISOString().slice(0, 10);
    const header = ['Name', 'Quantity', 'Storage Place', 'Expiry Date', 'Status'];
    const rows = items.map((item) => {
      let status = 'Fresh';
      if (item.expiry_date < today) status = 'Expired';
      else {
        const diffDays = Math.round(
          (new Date(`${item.expiry_date}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000
        );
        if (diffDays <= 2) status = 'Expiring soon';
      }
      return [item.name, item.quantity, item.storage_place, item.expiry_date, status]
        .map(escapeCsvCell)
        .join(',');
    });

    const csv = '\uFEFF' + [header.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fridge-rescue-items.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

app.post('/api/rescue-recipe', async (req, res, next) => {
  try {
    const items = await listItems();
    if (items.length === 0) {
      return res.json({
        empty: true,
        message: 'Your shared kitchen is empty! Add a few items first and we will rescue them into a meal.'
      });
    }

    const clientToday =
      typeof req.body?.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.localDate)
        ? req.body.localDate
        : new Date().toISOString().slice(0, 10);

    const nonExpired = items.filter((item) => item.expiry_date >= clientToday);
    const targetItems = (nonExpired.length > 0 ? nonExpired : items).slice(0, 5);
    const allExpiredWarning = nonExpired.length === 0;

    let recipe;
    if (process.env.GEMINI_API_KEY) {
      recipe = await generateRecipeWithGemini(targetItems);
    } else if (process.env.OPENAI_API_KEY) {
      recipe = await generateRecipeWithOpenAI(targetItems);
    } else {
      return res.status(503).json({
        error: 'AI recipe service is not configured yet. Add GEMINI_API_KEY or OPENAI_API_KEY in the server environment.'
      });
    }

    res.json({
      empty: false,
      allExpiredWarning,
      usedItems: targetItems.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        expiry_date: i.expiry_date
      })),
      recipe
    });
  } catch (err) {
    console.error('Recipe generation failed:', err);
    res.status(502).json({
      error: 'Could not generate a recipe right now. Please try again in a moment.'
    });
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Fridge Rescue running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
