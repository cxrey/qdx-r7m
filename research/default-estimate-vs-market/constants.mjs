// Dates and rates fixed in METHOD.md §3; test rates as raised in Deviation 1.
const at = (d) => Date.parse(`${d}T00:00:00Z`) / 1000;
export const SPLIT = at('2026-04-01');
export const TRAIN_FROM = at('2024-01-01');
export const LAST = at('2026-12-22');
export const HORIZONS = [1, 7, 30];
export const RATES = { train: { 1: 0.05, 7: 0.15, 30: 0.6 }, test: { 1: 1, 7: 1, 30: 1 } };
