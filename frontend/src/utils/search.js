const SEPARATORS = /[^\p{L}\p{N}]+/u;

const wordsOf = (text) => text.toLowerCase().split(SEPARATORS).filter(Boolean);

export function matchesSearch(query, fields, { digitFields = [] } = {}) {
  const terms = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;

  const words = wordsOf(fields.filter(Boolean).join(" "));
  const digitText = digitFields.filter(Boolean).map((value) => String(value).replace(/\D/g, ""));

  return terms.every((term) => {
    const parts = wordsOf(term);
    if (parts.length && parts.every((part) => words.some((word) => word.startsWith(part)))) return true;
    const digits = term.replace(/\D/g, "");
    return digits.length > 0 && digits.length === term.replace(/[\s\-+().]/g, "").length && digitText.some((d) => d.includes(digits));
  });
}
