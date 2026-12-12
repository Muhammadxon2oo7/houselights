import type { ReactNode } from 'react';

const Icon = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Pin = () => <Icon><path d="M6 2h4l-.6 4.2L12 8.5H4l2.6-2.3L6 2ZM8 8.5V14" /></Icon>;
export const Plus = () => <Icon><path d="M8 3v10M3 8h10" /></Icon>;
export const Close = () => <Icon><path d="m4 4 8 8M12 4l-8 8" /></Icon>;
export const Undo = () => <Icon><path d="M3 6.5h6.5a3.5 3.5 0 0 1 0 7H6M3 6.5 5.8 3.7M3 6.5l2.8 2.8" /></Icon>;
export const Play = () => <Icon><path d="M5 3.2v9.6l7.5-4.8L5 3.2Z" /></Icon>;
export const Pause = () => <Icon><path d="M5.5 3.5v9M10.5 3.5v9" /></Icon>;
export const Person = () => <Icon><circle cx="8" cy="5.2" r="2.4" /><path d="M3.5 13.2c.5-2.4 2.2-3.6 4.5-3.6s4 1.2 4.5 3.6" /></Icon>;
export const Check = () => <Icon><path d="m3.5 8.5 3 3 6-7" /></Icon>;
export const Warn = () => <Icon><path d="M8 2.5 14 13H2L8 2.5ZM8 6.5v3M8 11.3v.1" /></Icon>;
export const Chat = () => <Icon><path d="M2.5 3.5h11v7.5H8L5 13.5V11H2.5V3.5Z" /></Icon>;
export const Down = () => <Icon><path d="m4.5 6.5 3.5 3.5 3.5-3.5" /></Icon>;
export const Back = () => <Icon><path d="M9.5 3.5 5 8l4.5 4.5" /></Icon>;
export const Open = () => <Icon><path d="M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.2 3.8 7.5 8.5" /></Icon>;

/** The H of Houselights, with light falling from its crossbar. Same drawing as static/icons/houselights.svg. */
export const Mark = () => (
  <svg className="logo" width="44" height="44" viewBox="0 0 24 24" aria-hidden="true">
    <rect width="24" height="24" rx="5.5" fill="#FFC46B" />
    <path d="M4.5 5H9v4.6h6V5h4.5v14h-2.2l-2.9-6.2H9.6L6.7 19H4.5z" fill="#12151D" stroke="#12151D" strokeWidth=".9" strokeLinejoin="round" />
  </svg>
);
