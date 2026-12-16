import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Home } from './Home.tsx';
import { ReportPage } from './ReportPage.tsx';
import './styles.css';

const id = /^\/r\/([\w-]+)\/?$/.exec(location.pathname)?.[1];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <header className="top"><a href="/"><img src="/icon.svg" alt="" width="24" height="24" />Site Auditor</a></header>
    <main>{id ? <ReportPage id={id} /> : <Home />}</main>
  </StrictMode>,
);
