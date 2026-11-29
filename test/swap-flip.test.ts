import { describe, it, expect } from 'vitest';
import { flipSwapPair } from '../src/lib/swap-flip';

describe('swap flip', () => {
  it('swaps pay and receive when both sides are set', () => {
    expect(flipSwapPair('1.3.0', '1.3.113')).toEqual({ fromId: '1.3.113', toId: '1.3.0' });
  });
  it('moves the current pay asset to receive when receive is empty, picking another held asset to pay', () => {
    expect(flipSwapPair('1.3.0', null, ['1.3.0', '1.3.121'])).toEqual({ fromId: '1.3.121', toId: '1.3.0' });
  });
  it('leaves pay empty when no other held asset exists, so the user can pick one', () => {
    expect(flipSwapPair('1.3.0', null, ['1.3.0'])).toEqual({ fromId: '', toId: '1.3.0' });
    expect(flipSwapPair('1.3.0', null, [])).toEqual({ fromId: '', toId: '1.3.0' });
  });
});
