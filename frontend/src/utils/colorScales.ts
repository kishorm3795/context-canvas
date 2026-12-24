import type { CSSProperties } from 'react';
import { scaleSequential } from 'd3-scale';
import { interpolateInferno, interpolateTurbo } from 'd3-scale-chromatic';
import type { HeatmapPalette } from '../types/graph';

export const HALLUCINATION_PROB_THRESHOLD = 0.35;

const infernoScale = scaleSequential(interpolateInferno).domain([0, 1]);
const turboScale = scaleSequential(interpolateTurbo).domain([0, 1]);

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function parseRgbString(color: string): [number, number, number] {
  const rgbMatch = color.match(/rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)/i);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  const hex = color.trim().replace('#', '');
  if (/^[\da-f]{6}$/i.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  return [56, 189, 248];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Perceptual color mapping for attention scores [0, 1] using d3-scale & d3-interpolate.
 * Shifts Inferno slightly away from pure black so low-to-mid tokens remain legible on obsidian glass.
 */
export function samplePaletteColor(score: number, palette: HeatmapPalette = 'inferno'): string {
  const clamped = clamp01(score);
  if (palette === 'turbo') {
    const [r, g, b] = parseRgbString(turboScale(0.1 + clamped * 0.85));
    return rgbToHex(r, g, b);
  }
  if (palette === 'classic') {
    if (clamped >= 0.7) return '#FF3366';
    if (clamped >= 0.35) return '#FFB800';
    return '#38BDF8';
  }
  // Inferno: start at 0.24 so dark backgrounds retain clear contrast
  const [r, g, b] = parseRgbString(infernoScale(0.24 + clamped * 0.74));
  return rgbToHex(r, g, b);
}

/**
 * Inline heat style for attention tokens across Inferno, Turbo, or Classic palettes.
 */
export function getPaletteTokenHeatStyle(
  score: number,
  palette: HeatmapPalette = 'inferno'
): CSSProperties {
  const clamped = clamp01(score);
  if (clamped < 0.12) {
    return {
      color: '#CBD5E1',
      backgroundColor: 'transparent',
      borderColor: 'transparent',
    };
  }
  const hex = samplePaletteColor(clamped, palette);
  const [r, g, b] = parseRgbString(hex);
  const bgAlpha = 0.14 + clamped * 0.26;
  const borderAlpha = 0.28 + clamped * 0.42;
  return {
    color: clamped >= 0.72 ? '#FFF7ED' : '#F8FAFC',
    backgroundColor: `rgba(${r}, ${g}, ${b}, ${bgAlpha.toFixed(3)})`,
    borderColor: `rgba(${r}, ${g}, ${b}, ${borderAlpha.toFixed(3)})`,
  };
}

/**
 * Color mapping for token generation probabilities (logprobs):
 * low-probability tokens (< 0.35) glow crimson as hallucination risks.
 */
export function getLogprobTokenStyle(
  prob: number,
  palette: HeatmapPalette = 'inferno'
): CSSProperties {
  const p = clamp01(prob);
  if (p < HALLUCINATION_PROB_THRESHOLD) {
    const severity = 1 - p / HALLUCINATION_PROB_THRESHOLD;
    return {
      color: '#FECDD3',
      backgroundColor: `rgba(255, 51, 102, ${(0.22 + severity * 0.22).toFixed(3)})`,
      borderColor: `rgba(255, 51, 102, ${(0.55 + severity * 0.35).toFixed(3)})`,
      textDecoration: 'underline wavy rgba(255, 51, 102, 0.75)',
      textUnderlineOffset: '2px',
    };
  }
  // Invert risk (1 - p) for subtle palette tinting on uncertain-but-safe tokens
  if (p < 0.65) {
    const hex = samplePaletteColor(1 - p, palette);
    const [r, g, b] = parseRgbString(hex);
    return {
      color: '#FDE68A',
      backgroundColor: `rgba(${r}, ${g}, ${b}, 0.18)`,
      borderColor: `rgba(${r}, ${g}, ${b}, 0.42)`,
    };
  }
  return {
    color: '#E2E8F0',
    backgroundColor: 'rgba(0, 255, 157, 0.06)',
    borderColor: 'rgba(0, 255, 157, 0.16)',
  };
}

export function isHallucinationRisk(prob: number): boolean {
  return clamp01(prob) < HALLUCINATION_PROB_THRESHOLD;
}

/**
 * Rebuilds text after removing hallucinated (low-probability) tokens.
 */
export function pruneHallucinatedTokenList<T extends { token: string; prob: number; is_hallucination_risk?: boolean }>(
  tokens: T[],
  threshold: number = HALLUCINATION_PROB_THRESHOLD
): { keptTokens: T[]; prunedText: string; removedCount: number } {
  const keptTokens = tokens.filter((t) => !(t.is_hallucination_risk ?? t.prob < threshold));
  const removedCount = tokens.length - keptTokens.length;
  const prunedText = keptTokens
    .map((t) => t.token)
    .join('')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { keptTokens, prunedText, removedCount };
}
