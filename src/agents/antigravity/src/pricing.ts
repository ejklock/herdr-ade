// What a model's tokens cost in US dollars, as data, for the models Antigravity CLI offers.
//
// Sources, copied 2026-12-27: Google's Gemini API pricing page, https://aistudio.google.com/docs/pricing (paid tier,
// standard), and Anthropic's, https://platform.claude.com/docs/en/about-claude/pricing. Prices are per million tokens; an
// account that signs in with Google pays by its plan and not by the token. On both pages a cached token read costs a twentieth
// of the input price for these models. A write to the cache costs 1.25 times the input price, for Claude already and for Gemini
// from 2027-01-12 on, and Antigravity records no such writes, so the cost may be that much too low for the tokens written.

/** The tokens of one request by what they cost; the input is without the tokens read from the cache. */
export type PricedTokens = { input: number; output: number; cacheRead: number };

type Model = { input: number; output: number; window?: number };

const READ_SHARE = 0.05;
const MILLION = 1_000_000;
/** The context of every Gemini 4 model, as its page says (https://aistudio.google.com/docs/models). */
const GEMINI_WINDOW = 1_048_576;

const MODELS: ReadonlyMap<string, Model> = new Map([
  ["gemini-4-carbon", { input: 4, output: 20, window: GEMINI_WINDOW }],
  ["gemini-4-neon", { input: 3, output: 15, window: GEMINI_WINDOW }],
  ["gemini-4-hydrogen", { input: 1.5, output: 7.5, window: GEMINI_WINDOW }],
  ["gemini-helium", { input: 1.5, output: 7.5, window: GEMINI_WINDOW }],
  ["claude-opus-5-5", { input: 4, output: 20 }],
  ["claude-sonnet-5-5", { input: 2, output: 10 }],
]);

/** How hard the model thinks, which Antigravity puts after its name: `gemini-4-neon-high`. */
const EFFORT = /-(?:minimal|low|medium|high|xhigh|max)$/;

const modelOf = (name: string): Model | undefined => MODELS.get(name.replace(EFFORT, ""));

/**
 * @param {string} model - The model's name, as a step records it.
 * @returns {number | undefined} How many tokens its context holds; undefined for a model it is not known of.
 */
export const windowOf = (model: string): number | undefined => modelOf(model)?.window;

/**
 * What tokens cost.
 *
 * @param {string} model - The model's name, as a step records it.
 * @param {PricedTokens} tokens - The tokens.
 * @returns {number | undefined} The cost in US dollars; undefined for a model with no known price, never a guess.
 */
export function costOf(model: string, { input, output, cacheRead }: PricedTokens): number | undefined {
  const price = modelOf(model);
  if (price === undefined) return undefined;
  return (input * price.input + cacheRead * price.input * READ_SHARE + output * price.output) / MILLION;
}
