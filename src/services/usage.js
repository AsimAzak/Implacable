import { getDatabase } from '../database/database.js';
import { createId } from './validation.js';

const PRICING_KEY = 'ai.model_pricing';

export async function getModelPricing() {
  try {
    const result = await getDatabase().query('SELECT value FROM settings WHERE key = ?', [PRICING_KEY]);
    return JSON.parse(result.values?.[0]?.value ?? '{}');
  } catch { return {}; }
}

export async function saveModelPricing(model, input, cached, output) {
  const values = [input, cached, output].map(Number);
  if (!model || values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new TypeError('Model pricing must be non-negative numbers per million tokens.');
  }
  const pricing = await getModelPricing();
  pricing[model] = { input: values[0], cached: values[1], output: values[2] };
  await getDatabase().run(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [PRICING_KEY, JSON.stringify(pricing)],
  );
  return pricing;
}

export async function recordAPIUsage({ model, usage = {}, requestType, toolUsage = [] }) {
  const input = Number(usage.input_tokens ?? 0);
  const cached = Number(usage.input_tokens_details?.cached_tokens ?? usage.cached_input_tokens ?? 0);
  const output = Number(usage.output_tokens ?? 0);
  let estimatedCost = null;
  try {
    const pricing = (await getModelPricing())[model];
    if (pricing && Number.isFinite(pricing.input) && Number.isFinite(pricing.output)) {
      estimatedCost = Math.max(0, (input - cached) * pricing.input / 1e6 + cached * (pricing.cached ?? pricing.input) / 1e6 + output * pricing.output / 1e6);
    }
  } catch { /* Pricing is optional and never blocks a conversation. */ }
  await getDatabase().run(
    `INSERT INTO api_usage (id, model, input_tokens, cached_input_tokens, output_tokens, request_type, tool_usage, estimated_cost, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [createId(), model, input, cached, output, requestType, [...new Set(toolUsage)].join(','), estimatedCost, new Date().toISOString()],
  );
}

export async function getUsageSummary() {
  const rows = (await getDatabase().query('SELECT * FROM api_usage ORDER BY created_at DESC')).values ?? [];
  const total = rows.reduce((out, row) => {
    out.requests += 1; out.input += Number(row.input_tokens); out.cached += Number(row.cached_input_tokens); out.output += Number(row.output_tokens);
    if (row.estimated_cost !== null) out.cost += Number(row.estimated_cost);
    return out;
  }, { requests: 0, input: 0, cached: 0, output: 0, cost: 0 });
  const group = (key) => Object.values(rows.reduce((out, row) => {
    const value = key(row);
    out[value] ||= { key: value, requests: 0, input: 0, output: 0, cached: 0, cost: 0 };
    const item = out[value]; item.requests += 1; item.input += Number(row.input_tokens); item.output += Number(row.output_tokens); item.cached += Number(row.cached_input_tokens); item.cost += Number(row.estimated_cost ?? 0);
    return out;
  }, {}));
  return { total, byModel: group((row) => row.model), byDay: group((row) => row.created_at.slice(0, 10)), pricing: await getModelPricing() };
}
