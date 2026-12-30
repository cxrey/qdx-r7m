import { useState, useCallback, useEffect, useRef } from 'react';

const SLIDER_RESOLUTION = 1000;

/**
 * Logarithmic/cubic scale mapping for sliders with large ranges.
 * Maps a 0-SLIDER_RESOLUTION slider position to the actual value range using a cubic curve,
 * giving much more resolution at the low end.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure helper co-located with its only consumer; tested directly
export function createScaleMapper(min, max, useLogScale) {
  if (!useLogScale) {
    // Linear mapping
    return {
      toSlider: (val) => Math.round(((val - min) / (max - min)) * SLIDER_RESOLUTION),
      fromSlider: (pos) => min + ((pos / SLIDER_RESOLUTION) * (max - min)),
    };
  }
  // Cubic mapping: more resolution at low end
  const range = max - min;
  return {
    toSlider: (val) => {
      const normalized = (val - min) / range; // 0-1
      return Math.round(Math.pow(normalized, 1 / 3) * SLIDER_RESOLUTION); // cube root
    },
    fromSlider: (pos) => {
      const normalized = pos / SLIDER_RESOLUTION; // 0-1
      return min + range * Math.pow(normalized, 3); // cube
    },
  };
}

const SUFFIX_MULTIPLIER = { k: 1e3, m: 1e6, b: 1e9 };

/**
 * Parse a slider box's text into a number. Keeps digits, '.', '-' and a
 * trailing K/M/B suffix (case-insensitive), ignoring symbols like $ ¢ , and
 * spaces. Returns NaN when nothing numeric is left.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure helper co-located with its only consumer; tested directly
export function parseSliderValue(text) {
  const cleaned = String(text).replace(/[^0-9.kmb-]/gi, '');
  const match = cleaned.match(/^(-?\d*\.?\d+)([kmb])?$/i);
  if (!match) return NaN;
  // (rounded because 1.025 × 1,000,000 is 1,024,999.9999…)
  return Math.round(Number(match[1]) * (SUFFIX_MULTIPLIER[match[2]?.toLowerCase()] ?? 1) * 1e6) / 1e6;
}

/**
 * Smart rounding based on magnitude.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure helper co-located with its only consumer; tested directly
export function smartRound(val, min, max) {
  const range = max - min;
  if (range <= 1000) return Math.round(val);

  // Large ranges (e.g., volume in dollars)
  const abs = Math.abs(val);
  if (abs < 10_000) return Math.round(val / 100) * 100;
  if (abs < 100_000) return Math.round(val / 1_000) * 1_000;
  if (abs < 1_000_000) return Math.round(val / 5_000) * 5_000;
  if (abs < 10_000_000) return Math.round(val / 25_000) * 25_000;
  return Math.round(val / 100_000) * 100_000;
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/** `displayFormat`: (value) => text. The same function each time: a new one puts the current value back into the boxes, also while one is dragged. */
export default function DualRangeSlider({
  label, min, max, value, onChange, displayFormat = String, logScale, hint,
}) {
  const [lo, hi] = value;
  const useLog = logScale || (max - min > 100_000);

  const scaleRef = useRef(null);
  if (!scaleRef.current || scaleRef.current._min !== min || scaleRef.current._max !== max || scaleRef.current._log !== useLog) {
    scaleRef.current = { ...createScaleMapper(min, max, useLog), _min: min, _max: max, _log: useLog };
  }
  const scale = scaleRef.current;

  // Accepts what the boxes display: "$15K", "1.5M", "50¢", "365". A K/M/B
  // suffix scales the number.
  function parseRaw(text) {
    return parseSliderValue(text);
  }

  // --- Local text state for inputs (decoupled from shared filter state) ---
  const [loText, setLoText] = useState(() => displayFormat(lo));
  const [hiText, setHiText] = useState(() => displayFormat(hi));
  const [loFocused, setLoFocused] = useState(false);
  const [hiFocused, setHiFocused] = useState(false);
  const loDebounceRef = useRef(null);
  const hiDebounceRef = useRef(null);

  // Sync display text from parent value when NOT focused
  useEffect(() => {
    if (!loFocused) setLoText(displayFormat(lo));
  }, [lo, loFocused, displayFormat]);

  useEffect(() => {
    if (!hiFocused) setHiText(displayFormat(hi));
  }, [hi, hiFocused, displayFormat]);

  // Cleanup debounce timers
  useEffect(() => () => {
    if (loDebounceRef.current) clearTimeout(loDebounceRef.current);
    if (hiDebounceRef.current) clearTimeout(hiDebounceRef.current);
  }, []);

  // --- Commit functions (only called on blur/enter/debounce expiry). Text that is
  // not a number, or the value already in use, changes nothing. ---
  function commit(a, b) {
    const next = a > b ? [b, a] : [a, b]; // swapped if they crossed
    if (next[0] !== lo || next[1] !== hi) onChange(next);
  }
  function commitLo(text) {
    const typed = parseRaw(text);
    if (!isNaN(typed)) commit(clamp(typed, min, max), hi);
  }

  function commitHi(text) {
    const typed = parseRaw(text);
    if (!isNaN(typed)) commit(lo, clamp(typed, min, max));
  }

  // --- Text input handlers ---
  const onLoTextChange = (e) => {
    const val = e.target.value;
    setLoText(val);
    // Schedule debounced commit for this field only
    if (loDebounceRef.current) clearTimeout(loDebounceRef.current);
    loDebounceRef.current = setTimeout(() => commitLo(val), 600);
  };

  const onHiTextChange = (e) => {
    const val = e.target.value;
    setHiText(val);
    if (hiDebounceRef.current) clearTimeout(hiDebounceRef.current);
    hiDebounceRef.current = setTimeout(() => commitHi(val), 600);
  };

  const onLoFocus = () => {
    setLoFocused(true);
    setLoText(String(lo));
  };
  const onHiFocus = () => {
    setHiFocused(true);
    setHiText(String(hi));
  };

  const onLoBlur = () => {
    if (loDebounceRef.current) { clearTimeout(loDebounceRef.current); loDebounceRef.current = null; }
    commitLo(loText);
    setLoFocused(false);
  };
  const onHiBlur = () => {
    if (hiDebounceRef.current) { clearTimeout(hiDebounceRef.current); hiDebounceRef.current = null; }
    commitHi(hiText);
    setHiFocused(false);
  };

  const onLoKeyDown = (e) => {
    if (e.key === 'Enter') {
      if (loDebounceRef.current) { clearTimeout(loDebounceRef.current); loDebounceRef.current = null; }
      commitLo(loText);
      e.target.blur();
    }
  };
  const onHiKeyDown = (e) => {
    if (e.key === 'Enter') {
      if (hiDebounceRef.current) { clearTimeout(hiDebounceRef.current); hiDebounceRef.current = null; }
      commitHi(hiText);
      e.target.blur();
    }
  };

  // --- Slider handlers ---
  // Sliders operate on 0-1000 internal scale, mapped through scale functions
  const sliderLo = scale.toSlider(lo);
  const sliderHi = scale.toSlider(hi);

  // Local slider state for instant visual feedback — parent onChange only on drag end
  const [localSliderLo, setLocalSliderLo] = useState(sliderLo);
  const [localSliderHi, setLocalSliderHi] = useState(sliderHi);
  const isDraggingRef = useRef(false);
  const localValueRef = useRef(value);

  // Sync local slider + ref from parent when not dragging
  useEffect(() => {
    if (!isDraggingRef.current) {
      setLocalSliderLo(scale.toSlider(lo));
      setLocalSliderHi(scale.toSlider(hi));
      localValueRef.current = [lo, hi];
    }
  }, [lo, hi, scale]);

  const onMinSlider = useCallback((e) => {
    const pos = parseInt(e.target.value);
    const curHi = localValueRef.current[1];
    setLocalSliderLo(Math.min(pos, scale.toSlider(curHi))); // stops at the other thumb
    isDraggingRef.current = true;
    let raw = scale.fromSlider(pos);
    raw = smartRound(raw, min, max);
    raw = clamp(raw, min, max);
    const newVal = [Math.min(raw, curHi), curHi];
    localValueRef.current = newVal;
    setLoText(displayFormat(newVal[0]));
  }, [min, max, scale, displayFormat]);

  const onMaxSlider = useCallback((e) => {
    const pos = parseInt(e.target.value);
    const curLo = localValueRef.current[0];
    setLocalSliderHi(Math.max(pos, scale.toSlider(curLo)));
    isDraggingRef.current = true;
    let raw = scale.fromSlider(pos);
    raw = smartRound(raw, min, max);
    raw = clamp(raw, min, max);
    const newVal = [curLo, Math.max(raw, curLo)];
    localValueRef.current = newVal;
    setHiText(displayFormat(newVal[1]));
  }, [min, max, scale, displayFormat]);

  const handleDragEnd = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    onChange(localValueRef.current);
  }, [onChange]);

  const inputCls = "w-20 bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-100 text-center focus:outline-none focus:border-emerald-500 transition-colors";

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between gap-1">
        <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider shrink-0">
          {label}
        </label>
        <div className="flex items-center gap-1">
          <input type="text" value={loText} onChange={onLoTextChange}
            onFocus={onLoFocus} onBlur={onLoBlur} onKeyDown={onLoKeyDown}
            className={inputCls} />
          <span className="text-xs text-gray-600">—</span>
          <input type="text" value={hiText} onChange={onHiTextChange}
            onFocus={onHiFocus} onBlur={onHiBlur} onKeyDown={onHiKeyDown}
            className={inputCls} />
        </div>
      </div>
      <div className="relative mt-2">
        <input type="range" min={0} max={SLIDER_RESOLUTION} step={1} value={localSliderLo}
          onChange={onMinSlider} onMouseUp={handleDragEnd} onTouchEnd={handleDragEnd} onKeyUp={handleDragEnd} onBlur={handleDragEnd}
          className="w-full absolute" />
        <input type="range" min={0} max={SLIDER_RESOLUTION} step={1} value={localSliderHi}
          onChange={onMaxSlider} onMouseUp={handleDragEnd} onTouchEnd={handleDragEnd} onKeyUp={handleDragEnd} onBlur={handleDragEnd}
          className="w-full relative" style={{ marginTop: '12px' }} />
      </div>
      {hint && <p className="mt-1 text-[10px] leading-snug text-gray-500">{hint}</p>}
    </div>
  );
}
