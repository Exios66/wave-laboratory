/**
 * Who is aboard and what they wear, as parts of the crew pack: see `crewFigures.ts` for how a look
 * becomes a figure and `sailors.ts` for who stands where.
 */
import type { CrewLook } from './crewFigures';
import { OUTFITS, personFor, SAILOR_VARIANTS, SKIN_TONES, type OutfitKind } from './sailors';

/** Clothes: outfit part, hat part (none = bareheaded), cloth and hat colours, extras. */
interface Garment {
  body: string;
  hat?: string;
  top?: string;
  legs?: string;
  hatColor?: string;
  extra?: readonly string[];
}

const YELLOW = '#f2bd1d';
const ORANGE = '#e4631f';
const RED = '#c9302b';
const NAVY = '#24345a';
const KHAKI = '#b59f74';

/** Eight crew and two captains for every kind of vessel. */
const WARDROBE: Record<OutfitKind, { crew: readonly Garment[]; captains: readonly Garment[] }> = {
  navy: {
    crew: [
      { body: 'navy-whites', hat: 'dixie' },
      { body: 'navy-blues', hat: 'dixie' },
      { body: 'navy-working', hat: 'cap', top: '#3c5a86', hatColor: NAVY },
      { body: 'navy-whites', hat: 'dixie', extra: ['gear-binoculars'] },
      { body: 'navy-working', hat: 'helmet', top: '#56657a', hatColor: '#8b97a3' },
      { body: 'navy-blues', hat: 'dixie' },
      { body: 'navy-working', hat: 'beanie', top: '#3c5a86', hatColor: '#1d2436' },
      { body: 'navy-whites', hat: 'dixie', extra: ['gear-rope'] },
    ],
    captains: [
      { body: 'officer', hat: 'peaked', extra: ['gear-binoculars'] },
      { body: 'officer-whites', hat: 'peaked' },
    ],
  },
  merchant: {
    crew: [
      { body: 'coverall', hat: 'hardhat', top: ORANGE, hatColor: '#f4f4ef' },
      { body: 'hivis', hat: 'hardhat', top: '#3f6ea8', legs: '#33415c', hatColor: YELLOW },
      { body: 'coverall', hat: 'hardhat', top: '#2f62ad', hatColor: '#f4f4ef' },
      { body: 'hivis', hat: 'hardhat', top: '#8a8f96', legs: '#3c3f45', hatColor: '#2f7bd8' },
      { body: 'coverall', hat: 'cap', top: '#b93b27', hatColor: '#30343c' },
      {
        body: 'hivis',
        hat: 'hardhat',
        top: '#d8d2c2',
        legs: '#4a4338',
        hatColor: ORANGE,
        extra: ['gear-clipboard'],
      },
      { body: 'coverall', hat: 'beanie', top: '#3f7a4a', hatColor: '#d87a24' },
      { body: 'coverall', hat: 'hardhat', top: ORANGE, hatColor: YELLOW, extra: ['gear-rope'] },
    ],
    captains: [
      { body: 'officer-whites', hat: 'peaked', extra: ['gear-binoculars'] },
      { body: 'officer', hat: 'peaked' },
    ],
  },
  fishing: {
    crew: [
      { body: 'oilskin-coat', hat: 'souwester', top: YELLOW, hatColor: YELLOW },
      { body: 'oilskin-bib', hat: 'beanie', top: ORANGE, hatColor: '#30415f' },
      { body: 'oilskin-bib', hat: 'cap', top: YELLOW, hatColor: '#2e6b4f' },
      { body: 'oilskin-coat', hat: 'beanie', top: '#2f8a5a', hatColor: '#8d2f2b' },
      { body: 'oilskin-bib', top: '#d9562a' },
      { body: 'oilskin-coat', hat: 'souwester', top: ORANGE, hatColor: ORANGE },
      { body: 'oilskin-bib', hat: 'beanie', top: YELLOW, hatColor: RED, extra: ['gear-rope'] },
      { body: 'oilskin-coat', hat: 'souwester', top: '#2f6f9c', hatColor: YELLOW },
    ],
    captains: [
      { body: 'oilskin-bib', hat: 'cap', top: '#33475f', hatColor: '#1f2a40' },
      { body: 'oilskin-coat', hat: 'beanie', top: '#39465e', hatColor: RED },
    ],
  },
  rescue: {
    crew: [
      { body: 'rescue', hat: 'helmet', top: YELLOW, hatColor: '#f4f4ef' },
      { body: 'rescue', hat: 'helmet', top: RED, hatColor: YELLOW },
      { body: 'rescue', hat: 'helmet', top: '#27466f', hatColor: '#f4f4ef', extra: ['gear-rope'] },
      { body: 'rescue', hat: 'helmet', top: YELLOW, hatColor: ORANGE },
      { body: 'rescue', top: RED },
      { body: 'rescue', hat: 'helmet', top: '#27466f', hatColor: RED },
      { body: 'rescue', hat: 'beanie', top: YELLOW, hatColor: '#1d2740' },
      { body: 'rescue', hat: 'helmet', top: RED, hatColor: '#f4f4ef' },
    ],
    captains: [
      { body: 'rescue', hat: 'helmet', top: NAVY, hatColor: YELLOW },
      { body: 'rescue', hat: 'cap', top: NAVY, hatColor: '#f4f4ef' },
    ],
  },
  yacht: {
    crew: [
      { body: 'polo', hat: 'cap', top: '#dd4a58', legs: KHAKI, hatColor: '#f2f2ee' },
      { body: 'breton', hat: 'straw', legs: '#33466b' },
      { body: 'spray-jacket', hat: 'cap', top: '#e0472f', legs: '#2c3444', hatColor: NAVY },
      { body: 'polo', top: '#2b9c99', legs: '#f0ece0', extra: ['shades'] },
      { body: 'breton', legs: '#c25a43', extra: ['shades'] },
      { body: 'spray-jacket', top: '#e9c52f', legs: '#39465e' },
      { body: 'polo', hat: 'straw', top: '#f1f1ea', legs: '#2f4772' },
      { body: 'spray-jacket', hat: 'beanie', top: '#3b86c4', legs: KHAKI, hatColor: ORANGE },
    ],
    captains: [
      { body: 'polo', hat: 'peaked', top: NAVY, legs: '#efe9da', extra: ['gear-binoculars'] },
      { body: 'breton', hat: 'peaked', legs: NAVY },
    ],
  },
  pirate: {
    crew: [
      { body: 'pirate-shirt', hat: 'bandana', legs: '#5a4330', hatColor: RED },
      { body: 'pirate-vest', legs: '#3a3a46', extra: ['eyepatch'] },
      { body: 'pirate-shirt', hat: 'bandana', legs: '#3d4a37', hatColor: '#23406e' },
      { body: 'pirate-vest', hat: 'bandana', legs: '#6b5a3a', hatColor: '#d7a12a' },
      { body: 'pirate-shirt', legs: '#40302a', extra: ['gear-rope'] },
      { body: 'pirate-vest', hat: 'straw', legs: '#5a4330' },
      { body: 'pirate-shirt', hat: 'beanie', legs: '#2f3a52', hatColor: '#8d2f2b' },
      {
        body: 'pirate-vest',
        hat: 'bandana',
        legs: '#33302c',
        hatColor: '#2f6b3a',
        extra: ['eyepatch'],
      },
    ],
    captains: [
      { body: 'pirate-coat', hat: 'tricorn', top: '#8e1f24', legs: '#2a2018' },
      {
        body: 'pirate-coat',
        hat: 'tricorn',
        top: '#24344f',
        legs: '#3a2c20',
        extra: ['eyepatch'],
      },
    ],
  },
};

/** The figure for an outfit's look `variant` (see `personFor`). */
export function crewLook(outfit: number, variant: number): CrewLook {
  const { crew, captains } = WARDROBE[OUTFITS[outfit % OUTFITS.length]!];
  const wear = variant < SAILOR_VARIANTS ? crew[variant]! : captains[variant - SAILOR_VARIANTS]!;
  const who = personFor(outfit, variant);
  const parts = [`body-${wear.body}`, 'face'];
  // Big hair is pressed flat under a hat.
  const flat = wear.hat && (who.hair === 'short' || who.hair === 'curly');
  if (who.hair !== 'bald') parts.push(`hair-${flat ? 'trim' : who.hair}`);
  if (who.beard) parts.push(who.skin % 2 === 0 ? 'beard-full' : 'beard-close');
  if (wear.hat) parts.push(`hat-${wear.hat}`);
  parts.push(...(wear.extra ?? []));
  return {
    parts,
    skin: SKIN_TONES[who.skin]![0],
    hair: who.beard && who.hair === 'bald' ? who.beard : who.hairColor,
    top: wear.top ?? '#ffffff',
    legs: wear.legs ?? '#ffffff',
    hat: wear.hatColor ?? '#ffffff',
  };
}
