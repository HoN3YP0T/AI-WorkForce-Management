// The office website, every page of it, started inside the preview.
import { Component, type ComponentType, type ReactNode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../web/app/globals.css';
import AppLayout from '../../../web/app/(app)/layout';
import { applyAppearance } from '../../../web/lib/appearance';
import { Params, match, useHere } from './routes';

class Catch extends Component<{ children: ReactNode }, { message?: string }> {
  state: { message?: string } = {};
  static getDerivedStateFromError(e: Error) { return { message: e.message }; }
  render() { return this.state.message ? <p className="error">{this.state.message}</p> : this.props.children; }
}

function Site() {
  const here = useHere();
  const path = here.split('?')[0]!;
  const found = match(path);
  useEffect(() => { if (path === '/' || !found) location.replace('#/overview'); }, [path, found]);
  if (!found) return null;
  const Page = found.page as ComponentType;
  const page = <Catch key={path}><Params.Provider value={found.params}><Page /></Params.Provider></Catch>;
  return found.inside ? <AppLayout>{page}</AppLayout> : page;
}

applyAppearance();
createRoot(document.getElementById('root')!).render(<Site />);
