// Optional imported explanations must never make an otherwise valid recipe fail.
export const parameterGuideText = value => typeof value === 'string' ? value.trim() : '';

export function normalizeParameterGuide(value) {
  const documentation = parameterGuideText(value?.documentation);
  return documentation ? {documentation} : null;
}
