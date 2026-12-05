import type { ProfileName } from './tuning';

/**
 * The three kinds of stranger, by name. A stranger's type is also their catcher profile and how
 * they're helped (src/help.ts). The names are the only words on their character cards.
 *
 * - Odile, the baker: fetch the bread. Catches you on a soft cushion.
 * - Brann, the blacksmith: hammer away (mash). Catches you on a spring that bounces you up.
 * - Pip, the kid: press in time. Catches you on a slanted block that throws you sideways.
 */
export const CHARACTER_NAMES: Record<ProfileName, string> = {
  soft: 'Odile',
  springy: 'Brann',
  sideways: 'Pip',
};

/** Tower order of the types on cards: baker, blacksmith, kid. */
export const CHARACTER_ORDER: ProfileName[] = ['soft', 'springy', 'sideways'];
