import type { Accent, CalendarDay } from '@/lib/types';

/**
 * The share card: the streak and the month, drawn to a PNG you can post.
 *
 * Always the light "paper" palette, never the viewer's theme. A share image is
 * looked at outside the app, usually on someone else's screen, and "it came out
 * dark because my phone was in dark mode" is a bug report rather than a
 * feature. These are the light-theme tokens from index.css converted to sRGB
 * once, here, so canvas never has to parse oklch — support for that is recent
 * enough that a silent fallback to black is a real outcome on older phones.
 */
const C = {
  background: '#fefaf0',
  foreground: '#3f2b21',
  card: '#fffff9',
  primary: '#e1764b',
  muted: '#f4eee1',
  mutedForeground: '#79685b',
  border: '#e3d9cb',
  paper: '#fef6e8',
  inkSoft: '#635146',
} as const;

const ACCENT_HEX: Record<Accent, string> = {
  peach: '#fda578',
  sage: '#8bc098',
  lavender: '#b6a1df',
  sky: '#7ac2e8',
  butter: '#ead47d',
  blush: '#f7a3ad',
};

/** Matches StreakGarden: the row grows through these as the streak does. */
const STAGES = ['🌱', '🌿', '🪴', '🌾', '🌻'];

const W = 1080;
const H = 1350;   // 4:5 — the tallest a feed will show without cropping.

export type ShareCard = {
  displayName: string;
  streak: number;
  streakWeeks: number;
  totalDays: number;
  thisMonth: number;
  year: number;
  month: number;
  days: CalendarDay[];
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Waits for the webfonts to be usable before measuring anything.
 *
 * Canvas does not queue on font loading the way the DOM does: draw before
 * Fraunces is ready and it silently falls back to a serif at a different width,
 * so a centred heading ends up off-centre with no error anywhere.
 */
async function fontsReady() {
  try {
    await document.fonts.ready;
    await Promise.all([
      document.fonts.load('700 150px Fraunces'),
      document.fonts.load('700 34px Nunito'),
    ]);
  } catch {
    // Fonts are a nicety; the card is still legible in the fallback stack.
  }
}

export async function renderShareCard(data: ShareCard): Promise<Blob> {
  await fontsReady();

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the card.');

  const display = (size: number, weight = 700) => `${weight} ${size}px Fraunces, Georgia, serif`;
  const body = (size: number, weight = 700) => `${weight} ${size}px Nunito, system-ui, sans-serif`;
  const centre = (text: string, y: number) => ctx.fillText(text, W / 2, y);

  // --- ground --------------------------------------------------------------
  ctx.fillStyle = C.background;
  ctx.fillRect(0, 0, W, H);

  // The same drifting blobs as the app, frozen.
  for (const [x, y, r, colour] of [
    [180, 220, 340, ACCENT_HEX.peach],
    [900, 380, 300, ACCENT_HEX.butter],
    [760, 1180, 380, ACCENT_HEX.sage],
  ] as const) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, colour + '55');
    g.addColorStop(1, colour + '00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // --- wordmark ------------------------------------------------------------
  ctx.font = display(46);
  ctx.fillStyle = C.inkSoft;
  centre('🌻  radius', 120);

  // --- the number ----------------------------------------------------------
  ctx.font = display(230);
  ctx.fillStyle = C.primary;
  centre(String(data.streak), 380);

  ctx.font = body(40);
  ctx.fillStyle = C.inkSoft;
  centre('day streak', 440);

  if (data.streakWeeks > 1) {
    ctx.font = body(30, 600);
    ctx.fillStyle = C.mutedForeground;
    centre(`${data.streakWeeks} weeks running`, 488);
  }

  // --- the garden ----------------------------------------------------------
  const shown = Math.min(Math.max(data.streak, 0), 14);
  if (shown > 0) {
    const size = 54;
    const gap = 12;
    const totalW = shown * size + (shown - 1) * gap;
    let x = (W - totalW) / 2 + size / 2;
    ctx.font = `${size}px system-ui, "Apple Color Emoji", sans-serif`;
    for (let i = 0; i < shown; i++) {
      const stage = STAGES[Math.min(STAGES.length - 1, Math.floor((i / Math.max(shown - 1, 1)) * STAGES.length))];
      ctx.fillText(stage, x, 580);
      x += size + gap;
    }
  }

  // --- the month -----------------------------------------------------------
  const cardX = 110;
  const cardY = 640;
  const cardW = W - cardX * 2;
  const cardH = 500;

  ctx.fillStyle = C.card;
  roundRect(ctx, cardX, cardY, cardW, cardH, 44);
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = display(44);
  ctx.fillStyle = C.foreground;
  centre(
    new Date(data.year, data.month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
    cardY + 78,
  );

  const marked = new Map(data.days.map((d) => [d.attendance_date, d]));
  const daysInMonth = new Date(data.year, data.month, 0).getDate();
  const lead = (new Date(data.year, data.month - 1, 1).getDay() + 6) % 7;   // Monday-first

  const cell = 84;
  const dot = 62;
  const gridW = cell * 7;
  const gridX = cardX + (cardW - gridW) / 2;
  const gridY = cardY + 130;

  ctx.font = body(24, 800);
  ctx.fillStyle = C.mutedForeground;
  for (let i = 0; i < 7; i++) {
    ctx.fillText('MTWTFSS'[i], gridX + i * cell + cell / 2, gridY);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const slot = lead + day - 1;
    const cx = gridX + (slot % 7) * cell + cell / 2;
    const cy = gridY + 34 + Math.floor(slot / 7) * cell + dot / 2;
    const key = `${data.year}-${String(data.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const hit = marked.get(key);

    ctx.beginPath();
    ctx.arc(cx, cy, dot / 2, 0, Math.PI * 2);

    if (hit) {
      // A multi-place day splits its dot between the places' colours, the same
      // rule the app's own month grid uses.
      const accents = (hit.accents.length ? hit.accents : ['peach' as Accent]).slice(0, 3);
      if (accents.length === 1) {
        ctx.fillStyle = ACCENT_HEX[accents[0]] ?? ACCENT_HEX.peach;
      } else {
        const g = ctx.createLinearGradient(cx - dot / 2, cy - dot / 2, cx + dot / 2, cy + dot / 2);
        accents.forEach((a, i) => {
          const from = i / accents.length;
          const to = (i + 1) / accents.length;
          g.addColorStop(from, ACCENT_HEX[a] ?? ACCENT_HEX.peach);
          g.addColorStop(to, ACCENT_HEX[a] ?? ACCENT_HEX.peach);
        });
        ctx.fillStyle = g;
      }
      ctx.fill();
      ctx.fillStyle = C.foreground;
    } else {
      ctx.fillStyle = C.muted;
      ctx.fill();
      ctx.fillStyle = C.mutedForeground + '99';
    }

    ctx.font = body(26, 800);
    ctx.textBaseline = 'middle';
    ctx.fillText(String(day), cx, cy + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // --- footer --------------------------------------------------------------
  ctx.font = body(34, 800);
  ctx.fillStyle = C.inkSoft;
  centre(`${data.thisMonth} days this month · ${data.totalDays} all time`, H - 120);

  if (data.displayName) {
    ctx.font = body(28, 600);
    ctx.fillStyle = C.mutedForeground;
    centre(data.displayName, H - 70);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The card could not be encoded.'))),
      'image/png',
    );
  });
}

/**
 * Hand the card to the OS share sheet, or fall back to saving it.
 *
 * `canShare` has to be asked about the actual file: every browser has
 * `navigator.share`, and several of them cannot share files at all, so checking
 * for the function alone gets you a rejected promise on Android instead of a
 * download.
 */
export async function shareOrSave(blob: Blob, filename: string): Promise<'shared' | 'saved'> {
  const file = new File([blob], filename, { type: 'image/png' });

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (err) {
      // Dismissing the sheet is a choice, not a failure -- do not then shove a
      // download at someone who just backed out.
      if (err instanceof DOMException && err.name === 'AbortError') return 'shared';
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'saved';
}
