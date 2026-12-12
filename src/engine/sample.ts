import { readSheet } from './sheet';
import type { Show } from './types';

/** A one-day conference that does not exist, with the trouble real ones have. */
export const SAMPLE_SHEET = `Start | Length | Shortest | Stage | Title | People | Notes
08:30 | 30 | 30 | Main Stage | Doors and coffee | Tomas Reyes | Walk-in music from 08:25
09:00 | 10 | 8 | Main Stage | Welcome | Priya Nair | House lights to half on her first word
09:10 | 45 | 40 | Main Stage | Opening keynote: Built to be repaired | Lena Osei | Three videos, sound on all of them
09:55 | 20 | 10 | Main Stage | Coffee break | Tomas Reyes |
10:05 | 40 | 30 | Studio | Panel: Who pays for repair? | Lena Osei, Jonas Weber, Mei Tan | Lena comes straight from her keynote
10:15 | 30 | 24 | Main Stage | The thousand-hour battery | Daniel Cruz | Demo unit on stage left
10:15 | 60 | 45 | Workshop | Hands-on: Fix a lamp | Aisha Khan | Needs 12 benches
10:45 | 15 | 10 | Main Stage | Lightning round (optional) | Sam Whitlock |
10:50 | 25 | 20 | Studio | Designing the second life | Ines Marchetti |
11:00 | 20 | 15 | Main Stage | Live broadcast: The repair index (fixed) | Priya Nair, Daniel Cruz | Partner channel joins at 11:00:00
11:20 | 40 | 30 | Main Stage | Parts as a service | Jonas Weber |
11:20 | 40 | 30 | Studio | Field notes from 40 repair cafes | Aisha Khan |
12:00 | 60 | 45 | All | Lunch (fixed) | Tomas Reyes | Hot food. Kitchen needs 20 minutes' warning
13:00 | 35 | 28 | Main Stage | Why manuals matter | Mei Tan |
13:00 | 90 | 75 | Workshop | Hands-on: Rebuild a drill | Sam Whitlock |
13:10 | 30 | 24 | Studio | Standards that stick | Lena Osei |
13:35 | 25 | 20 | Main Stage | Warranty by design | Jonas Weber |
14:00 | 20 | 10 | Main Stage | Afternoon break | Tomas Reyes |
14:20 | 30 | 24 | Main Stage | Closing talk: Leave the screws | Daniel Cruz |
14:50 | 10 | 5 | Main Stage | Thanks and close | Priya Nair |`;

export function sampleShow(id: string, date: string, zone: string): Show {
  const { stages, people, cues } = readSheet(SAMPLE_SHEET);
  const roles: Record<string, string> = {
    'Priya Nair': 'Host',
    'Tomas Reyes': 'Front of house',
    'Lena Osei': 'Speaker',
    'Ines Marchetti': 'Speaker',
    'Jonas Weber': 'Speaker',
    'Mei Tan': 'Speaker',
    'Daniel Cruz': 'Speaker',
    'Aisha Khan': 'Workshop lead',
    'Sam Whitlock': 'Workshop lead',
  };
  return {
    id,
    title: 'Mend 2027',
    date,
    zone,
    stages: stages.map((s) => (s.name === 'Main Stage' ? s : { ...s, auto: true })),
    people: people.map((p) => ({ ...p, ...(roles[p.name] ? { role: roles[p.name] } : {}) })),
    cues,
    turnover: 60,
    walk: 5 * 60,
    curfew: 15 * 3600,
    phase: 'plan',
    changes: [],
    past: [],
    rev: 0,
  };
}

export function emptyShow(id: string, date: string, zone: string, title: string): Show {
  return {
    id,
    title,
    date,
    zone,
    stages: [{ id: 'main-stage', name: 'Main Stage' }],
    people: [],
    cues: [],
    turnover: 60,
    walk: 5 * 60,
    curfew: 18 * 3600,
    phase: 'plan',
    changes: [],
    past: [],
    rev: 0,
  };
}
