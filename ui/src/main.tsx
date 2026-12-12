import { Component, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { bridge } from './bridge';
import { Live } from './desk';
import { Panel } from './panel';
import { Toast } from './parts';
import { Plan } from './plan';
import { Start } from './start';
import './styles.css';
import { lastCall, useClock, useShow } from './use';
import { Wrap } from './wrap';

/** The first person of the day wakes the server, which can take some seconds. */
const Loading = () => (
  <div className="loading" role="status">
    <p>Opening the run of show</p>
  </div>
);

function Page() {
  const desk = useShow();
  const { opened, show, failed, note, setNote, open } = desk;
  const now = useClock(show);
  const [making, setMaking] = useState(false);
  // What could be undone in the plan cannot be undone in the show.
  const phase = show?.phase;
  useEffect(() => setNote(null), [phase, setNote]);
  const call = show && lastCall(show);
  useEffect(() => setNote((n) => (n?.call && n.call !== call ? null : n)), [call, setNote]);
  const live = !!show && now !== null;

  let body;
  if (failed && !opened) {
    body = (
      <div className="page start">
        <h1>Houselights did not open</h1>
        <p className="sub">{failed}</p>
        <button type="button" className="button strong" onClick={() => void open()}>
          Try again
        </button>
      </div>
    );
  } else if (!opened) body = <Loading />;
  else if (!show || making) body = <Start desk={desk} {...(show ? { onBack: () => setMaking(false) } : {})} />;
  else if (live) body = <Live desk={desk} show={show} now={now} />;
  else if (show.phase === 'done') body = <Wrap desk={desk} show={show} />;
  else body = <Plan desk={desk} show={show} onNew={() => setMaking(true)} />;

  return (
    <div className={live ? 'app dark' : 'app'}>
      {body}
      <Toast note={note} onDone={() => setNote(null)} />
    </div>
  );
}

/** Whatever breaks, the person calling the show gets a way back to it. */
class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="page start">
        <h1>This page stopped</h1>
        <p className="sub">The show is safe and still running for everyone else.</p>
        <button type="button" className="button strong" onClick={() => this.setState({ broken: false })}>
          Open it again
        </button>
      </div>
    );
  }
}

function App() {
  const [place, setPlace] = useState<{ where: 'page' | 'panel'; issue?: string } | null>(null);
  useEffect(() => void bridge.then((b) => b.place()).then(setPlace), []);
  if (!place) return <Loading />;
  return place.where === 'panel' ? <Panel issue={place.issue!} /> : <Page />;
}

createRoot(document.getElementById('root')!).render(
  <Safe>
    <App />
  </Safe>,
);
