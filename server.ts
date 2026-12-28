import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PSO_URL = 'https://psopk.com/fuel-prices/pol/archives';
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const PORT = 3000;
const HOST = '0.0.0.0';

interface PsoRateDto {
  effectiveFrom: string; // YYYY-MM-DD
  rate: number;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function htmlToText(html: string): string {
  const noScripts = html.replace(/<script[^>]*>[\s\S]*?<\/script>|<style[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const withBreaks = noScripts.replace(/<[^>]+>/g, '\n');
  const decoded = decodeHtmlEntities(withBreaks);
  return decoded.replace(/[ \t\r\f]+/g, ' ');
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function tryParsePsoDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, ' ');

  // "MMMM dd, yyyy" or "MMM dd, yyyy"
  const m1 = cleaned.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),\s+(\d{4})$/);
  if (m1) {
    const month = MONTHS[m1[1].toLowerCase()];
    const day = Number(m1[2]);
    const year = Number(m1[3]);
    if (month && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // "dd-MMM-yyyy" or "dd-MMM-yy"
  const m2 = cleaned.match(/^(\d{1,2})-([A-Za-z]{3,9})-(\d{2,4})$/);
  if (m2) {
    const day = Number(m2[1]);
    const month = MONTHS[m2[2].toLowerCase()];
    let year = Number(m2[3]);
    if (year < 100) year += 2000;
    if (month && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return null;
}

function extractPsoRates(html: string): PsoRateDto[] {
  const text = htmlToText(html);
  const found = new Map<string, number>();
  const datePattern = /Effective\s*From:\s*([A-Za-z]{3,9}\s+\d{1,2},\s+\d{4}|\d{1,2}-[A-Za-z]{3}-\d{2,4})/gi;
  const dieselPattern = /HI-CETANE\s+DIESEL\s+EURO\s*5\s*Rs\.?\s*([0-9]+(?:\.[0-9]+)?)\s*\/?Ltr/i;

  const matches = Array.from(text.matchAll(datePattern));
  for (let i = 0; i < matches.length; i++) {
    const startIdx = (matches[i].index ?? 0) + matches[i][0].length;
    const endIdx = i + 1 < matches.length
      ? (matches[i + 1].index ?? text.length)
      : Math.min(text.length, startIdx + 4000);
    const block = text.slice(startIdx, endIdx);

    const dieselMatch = block.match(dieselPattern);
    if (!dieselMatch) continue;

    const effective = tryParsePsoDate(matches[i][1]);
    if (!effective) continue;

    const rate = Number(dieselMatch[1]);
    if (!Number.isFinite(rate) || rate < 100 || rate > 1000) continue;

    found.set(effective, rate);
  }

  return Array.from(found.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([effectiveFrom, rate]) => ({ effectiveFrom, rate }));
}

async function readCappedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new Error('PSO response exceeds 5 MB limit — rejected');
    }
    return text;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error(`PSO response exceeds 5 MB limit (${total} bytes) — rejected`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'BGL Freight & Fuel Monitoring System' });
  });

  app.post('/api/pso/sync', async (_req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(PSO_URL, {
        headers: {
          'User-Agent': 'Mozilla/5.0 BGL-Freight-Monitor/1.3',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        res.status(502).json({
          ok: false,
          error: `PSO archive returned HTTP ${response.status}`,
          rates: [],
        });
        return;
      }

      const html = await readCappedBody(response);
      const rates = extractPsoRates(html);
      res.json({
        ok: true,
        sourceUrl: PSO_URL,
        fetchedAt: new Date().toISOString(),
        rates,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach PSO archive';
      res.status(502).json({
        ok: false,
        error: message,
        rates: [],
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`BGL Freight & Fuel Monitoring System running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
