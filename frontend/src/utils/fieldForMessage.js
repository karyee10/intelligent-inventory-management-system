export function fieldForMessage(message, pairs) {
  const text = String(message || "").toLowerCase();
  return pairs.find(([phrase]) => text.includes(phrase))?.[1] ?? null;
}
