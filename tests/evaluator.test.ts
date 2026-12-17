import { describe, expect, it } from 'vitest';
import { parseCard, parseCards } from '../src/shared/cards';
import { CATEGORY_NAMES, categoryOf, describe as describeHand, evaluate, bestFive } from '../src/shared/evaluator';

const ev = (s: string) => evaluate(parseCards(s));
const cat = (s: string) => CATEGORY_NAMES[categoryOf(ev(s))];

describe('evaluator', () => {
  it('detects every category', () => {
    expect(cat('As Ks Qs Js Ts 2d 3c')).toBe('同花顺');
    expect(cat('9c 9d 9h 9s Ks 2d 3c')).toBe('四条');
    expect(cat('Kc Kd Kh 7s 7d 2d 3c')).toBe('葫芦');
    expect(cat('Ah 9h 7h 4h 2h Kd Qc')).toBe('同花');
    expect(cat('9c Td Jh Qs Kd 2d 3c')).toBe('顺子');
    expect(cat('7c 7d 7h As Kd 2d 3c')).toBe('三条');
    expect(cat('7c 7d 5h 5s Kd 2d 3c')).toBe('两对');
    expect(cat('7c 7d 5h 4s Kd 2d 9c')).toBe('一对');
    expect(cat('7c Jd 5h 4s Kd 2d 9c')).toBe('高牌');
  });

  it('handles the wheel and steel wheel', () => {
    expect(describeHand(ev('Ac 2d 3h 4s 5d Kd Kc'))).toBe('顺子 5高');
    expect(ev('Ac 2d 3h 4s 5d')).toBeLessThan(ev('2c 3d 4h 5s 6d'));
    expect(describeHand(ev('Ah 2h 3h 4h 5h Kd Kc'))).toBe('同花顺 5高');
    expect(describeHand(ev('Ah Kh Qh Jh Th 9h 8h'))).toBe('皇家同花顺');
  });

  it('compares kickers correctly', () => {
    expect(ev('Ks Kh 7d 2c 9h Ad 3c')).toBeGreaterThan(ev('Ks Kh 7d 2c 9h Qd 3c'));
    // board plays → tie
    expect(ev('Ks Kh Kd Kc 9h 2d 3c')).toBe(ev('Ks Kh Kd Kc 9h 4d 5c'));
    // two pair: third pair kicker
    expect(ev('Ks Kh 7d 7c 5h 5d 3c')).toBe(ev('Ks Kh 7d 7c 5h 4d 3c'));
    expect(ev('Ks Kh 7d 7c 5h 5d Ac')).toBeGreaterThan(ev('Ks Kh 7d 7c 5h 5d Qc'));
  });

  it('full house from two trips uses higher trips', () => {
    expect(describeHand(ev('Kc Kd Kh 7s 7d 7h 3c'))).toBe('葫芦 K满7');
    expect(describeHand(ev('Kc Kd Kh 7s 7d Ah Ac'))).toBe('葫芦 K满A');
  });

  it('flush beats straight, ranks flush by top cards', () => {
    expect(ev('Ah 9h 7h 4h 2h')).toBeGreaterThan(ev('9c Td Jh Qs Kd'));
    expect(ev('Ah 9h 7h 4h 3h')).toBeGreaterThan(ev('Ah 9h 7h 4h 2h'));
    expect(describeHand(ev('Th 9h 7h 4h 3h Ad'))).toBe('同花 10高');
  });

  it('7-card shortcut equals the best of all 21 five-card combos', () => {
    for (let t = 0; t < 3000; t++) {
      const deck = Array.from({ length: 52 }, (_, i) => i).sort(() => Math.random() - 0.5);
      const seven = deck.slice(0, 7);
      let best = -1;
      for (let a = 0; a < 7; a++)
        for (let b = a + 1; b < 7; b++) {
          const five = seven.filter((_, i) => i !== a && i !== b);
          best = Math.max(best, evaluate(five));
        }
      expect(evaluate(seven)).toBe(best);
    }
  });

  it('bestFive returns the five cards making the hand', () => {
    const cards = parseCards('Kd 7c Ks Kh 7d 2c 9h');
    const best = bestFive(cards);
    expect(best).toHaveLength(5);
    expect(best).not.toContain(parseCard('2c'));
    expect(best).not.toContain(parseCard('9h'));
  });
});
