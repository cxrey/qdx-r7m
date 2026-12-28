import { describe, it, expect } from 'vitest';
import { processMarket } from '../processMarket';
import { makeMarket } from './helpers/marketFixtures';

describe('the number of conditions in the rules is a label only', () => {
  it('any number of detected conditions gives the same default estimate, side and edge', () => {
    const base = { id: 'm', question: 'Will the plan pass?', outcomePrices: '["0.850","0.150"]' };
    const plain = processMarket(makeMarket({ ...base, description: 'Resolves YES if the plan passes.' }));
    const descriptions = [
      'The plan must pass the House and the Senate and the committee.',
      'Resolves YES if all of the following happen: a vote, a signature, and publication.',
      `Resolves YES if:\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. step ${i + 1} is done`).join('\n')}`,
    ];
    const counts = descriptions.map((description) => {
      const m = processMarket(makeMarket({ ...base, description }));
      expect(m.flb).toEqual(plain.flb); // adjusted probabilities, best side, edges
      return m.resolutionAnalysis.conditionCount;
    });
    expect(counts).toEqual([2, 3, 12]); // still detected, for the label
  });
});
