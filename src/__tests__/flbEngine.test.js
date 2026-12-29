import { describe, it, expect } from 'vitest';
import { processMarket } from '../processMarket';
import { analyzeFLB } from '../FLBEngine';
import { makeMarket } from './helpers/marketFixtures';

describe('the wording of the rules', () => {
  it('any number of conditions gives the same price correction, side and edge (research only)', () => {
    const base = { id: 'm', question: 'Will the plan pass?', outcomePrices: '["0.850","0.150"]' };
    const plain = processMarket(makeMarket({ ...base, description: 'Resolves YES if the plan passes.' }));
    const descriptions = [
      'The plan must pass the House and the Senate and the committee.',
      'Resolves YES if all of the following happen: a vote, a signature, and publication.',
      `Resolves YES if:\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. step ${i + 1} is done`).join('\n')}`,
    ];
    expect(analyzeFLB(plain).adjustedYesProb).toBeGreaterThan(0.85); // the correction is at work here
    for (const description of descriptions) {
      // adjusted probabilities, best side, edges
      expect(analyzeFLB(processMarket(makeMarket({ ...base, description })))).toEqual(analyzeFLB(plain));
    }
  });
});
