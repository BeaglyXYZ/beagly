import type { RevealResponse } from "@beagly/shared";
import recorded from "./example-reveal.json";

/**
 * The card shown in "How it works": one recorded `/v1/reveal/3/155` response, stored as returned
 * (Quick set 3, settled, so the card never appears in a deck again and its answer is public).
 * `card` is the disguised front as it was dealt; `reveal` is what the player sees after the swipe.
 */
const response = recorded.response as RevealResponse;

export const EXAMPLE_CARD = response.card;
export const EXAMPLE_REVEAL = response.reveal;
export const EXAMPLE_FETCHED_AT = recorded.fetchedAt;
