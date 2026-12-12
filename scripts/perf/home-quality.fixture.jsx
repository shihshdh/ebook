import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { UIProvider } from '../../src/lib/ui.jsx';
import { loadLibrary } from '../../src/lib/library.js';
import NavBar, { TABS } from '../../src/components/NavBar.jsx';
import GlassTabBar from '../../src/components/GlassTabBar.jsx';
import Home from '../../src/pages/Home.jsx';
import LibraryGlass from '../../src/components/LibraryGlass.jsx';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/app.css';
import '../../src/styles/home.css';
import '../../src/styles/accounts.css';
import '../../src/styles/light.css';
import '../../src/styles/mobile.css';
import '../../src/styles/cards.css';
document.documentElement.classList.toggle('ui-mobile', window.__homeFixture.mobile);
document.documentElement.dataset.theme = window.__homeFixture.theme;
await loadLibrary();
const root = createRoot(document.getElementById('root'));
root.render(<MemoryRouter><UIProvider><LibraryGlass /><Home />
  {window.__homeFixture.mobile ?
    <GlassTabBar tabs={TABS.filter(t => t.to !== '/search')} searchTab={TABS.find(t => t.to === '/search')} /> :
    <NavBar />}
</UIProvider></MemoryRouter>);
window.renderPrism = async () => {
  const { default: PrismGlass } = await import('../../src/effects/PrismGlass.jsx');
  root.render(<PrismGlass title={['搜索']} />);
};
