import React, { useEffect, useRef, useState } from 'react';
import { BUBL_TUNING } from '../../shared/constants';
import type { BubbleType } from '../../shared/types';
import { useReducedMotion } from '../services/calmPrefs';
import {
  playEchoRippleSound,
  playLanternGlowSound,
  playSakuraPluckSound,
  playSpiritHumSound
} from '../services/soundEffects';

export type MoodType = keyof typeof BUBL_TUNING.moodDurationMs;
export interface MoodRequest {
  type: MoodType;
  key: number; // a new key replays the same mood
}

/** The sky mood a bubl of this type carries, if any. */
export function moodFor(type: BubbleType | undefined): MoodType | null {
  return type && type in BUBL_TUNING.moodDurationMs ? (type as MoodType) : null;
}

const TINTS: Record<MoodType, string> = {
  echo: 'transparent',
  lantern: 'radial-gradient(circle at 50% 45%, rgba(255, 205, 130, 0.30), rgba(60, 42, 28, 0.32) 72%)',
  haiku: 'linear-gradient(to bottom, rgba(255, 210, 222, 0.34), rgba(255, 236, 241, 0.16))',
  spirit: 'linear-gradient(to bottom, rgba(22, 26, 64, 0.58), rgba(58, 48, 92, 0.36))'
};

const SOUNDS: Record<MoodType, () => void> = {
  echo: playEchoRippleSound,
  lantern: playLanternGlowSound,
  haiku: playSakuraPluckSound,
  spirit: playSpiritHumSound
};

const FADE_MS = 1400;

/**
 * A short change in the person's own sky when they open a bubl that carries a mood.
 * It never blocks reading (no pointer events), plays once, then drifts back.
 * With reduced motion the colour changes gently and nothing moves.
 */
export const SkyMood: React.FC<{ mood: MoodRequest | null; onEnd: () => void }> = ({ mood, onEnd }) => {
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!mood) return;
    const duration = BUBL_TUNING.moodDurationMs[mood.type];
    SOUNDS[mood.type]();
    const show = requestAnimationFrame(() => setVisible(true));
    const hide = setTimeout(() => setVisible(false), Math.max(FADE_MS, duration - FADE_MS));
    const end = setTimeout(onEnd, duration);
    return () => {
      cancelAnimationFrame(show);
      clearTimeout(hide);
      clearTimeout(end);
      setVisible(false);
    };
  }, [mood?.key]);

  if (!mood) return null;
  const particles = !reducedMotion && (mood.type === 'haiku' || mood.type === 'spirit');

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-[60] overflow-hidden">
      <div
        className="absolute inset-0"
        style={{ background: TINTS[mood.type], opacity: visible ? 1 : 0, transition: `opacity ${FADE_MS}ms ease-in-out` }}
      />
      {mood.type === 'echo' && !reducedMotion && <div key={mood.key} className="sky-echo-ripple" />}
      {particles && <MoodParticles key={mood.key} kind={mood.type as 'haiku' | 'spirit'} visible={visible} />}
    </div>
  );
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  spin: number;
  phase: number;
}

/** A few petals drifting down (haiku) or fireflies wandering (spirit), drawn on one small canvas. */
const MoodParticles: React.FC<{ kind: 'haiku' | 'spirit'; visible: boolean }> = ({ kind, visible }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const w = () => window.innerWidth;
    const h = () => window.innerHeight;
    const count = kind === 'haiku' ? Math.min(10, BUBL_TUNING.moodMaxParticles) : BUBL_TUNING.moodMaxParticles;
    const particles: Particle[] = Array.from({ length: count }, () => ({
      x: Math.random() * w(),
      y: kind === 'haiku' ? -20 - Math.random() * h() * 0.6 : h() * (0.25 + Math.random() * 0.65),
      vx: (Math.random() - 0.5) * (kind === 'haiku' ? 0.4 : 0.3),
      vy: kind === 'haiku' ? 0.45 + Math.random() * 0.5 : (Math.random() - 0.5) * 0.25,
      size: kind === 'haiku' ? 5 + Math.random() * 4 : 1.6 + Math.random() * 1.4,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.03,
      phase: Math.random() * Math.PI * 2
    }));

    let alpha = 0;
    let frame = 0;
    let t = 0;
    const draw = () => {
      t += 1;
      alpha += ((visibleRef.current ? 1 : 0) - alpha) * 0.03;
      ctx.clearRect(0, 0, w(), h());
      for (const p of particles) {
        if (kind === 'haiku') {
          p.x += p.vx + Math.sin(t / 60 + p.phase) * 0.35;
          p.y += p.vy;
          p.angle += p.spin;
          if (p.y > h() + 20) {
            p.y = -20;
            p.x = Math.random() * w();
          }
          ctx.save();
          ctx.globalAlpha = alpha * 0.85;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle);
          ctx.fillStyle = p.phase > Math.PI ? '#F7B8C8' : '#FBD3DD';
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size, p.size * 0.6, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          p.x += p.vx + Math.sin(t / 90 + p.phase) * 0.25;
          p.y += p.vy + Math.cos(t / 110 + p.phase) * 0.2;
          if (p.x < 0 || p.x > w()) p.vx *= -1;
          if (p.y < 0 || p.y > h()) p.vy *= -1;
          const blink = 0.45 + 0.55 * Math.max(0, Math.sin(t / 40 + p.phase));
          const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 6);
          glow.addColorStop(0, `rgba(255, 244, 170, ${alpha * blink})`);
          glow.addColorStop(1, 'rgba(255, 244, 170, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [kind]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />;
};
