import { useEffect, useState } from 'react';
import './CheirapLanding.css';

type LandingPage = 'home' | 'about' | 'features' | 'how-it-works';

interface NavItem {
  id: LandingPage;
  label: string;
}

export interface CheirapLandingProps {
  illustrationSrc?: string;
  githubUrl?: string;
  onEnterPlayground: () => void;
  onWatchDemo?: () => void;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Home' },
  { id: 'about', label: 'About' },
  { id: 'features', label: 'Features' },
  { id: 'how-it-works', label: 'How It Works' },
];

const VALID_PAGES: LandingPage[] = ['home', 'about', 'features', 'how-it-works'];

function getPageFromHash(): LandingPage {
  const raw = window.location.hash.replace('#', '') as LandingPage;
  return VALID_PAGES.includes(raw) ? raw : 'home';
}

export default function CheirapLanding({
  illustrationSrc = '/cheirap-debate.png',
  githubUrl = 'https://github.com',
  onEnterPlayground,
  onWatchDemo,
}: CheirapLandingProps) {
  const [activePage, setActivePage] = useState<LandingPage>(() => getPageFromHash());
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [imgFailed, setImgFailed] = useState<boolean>(false);

  // Keep browser Back/Forward buttons synced with the active landing view
  useEffect(() => {
    const handleHashChange = () => {
      setActivePage(getPageFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Redirect immediately to the chosen page view and scroll smoothly to top
  const navigateToPage = (page: LandingPage) => {
    setActivePage(page);
    setMobileMenuOpen(false);
    window.history.pushState(null, '', `#${page}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="cheirap-page">
      {/* ================= TOP NAVIGATION (NO DUPLICATE CTA BUTTONS) ================= */}
      <header className="cheirap-header">
        <div className="cheirap-container cheirap-nav">
          <button
            type="button"
            className="cheirap-logo"
            onClick={() => navigateToPage('home')}
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2L2 7H22L12 2Z" fill="#16202A" />
              <rect x="4" y="8.5" width="16" height="1.8" fill="#16202A" />
              <rect x="5.5" y="11.5" width="2" height="7" fill="#16202A" />
              <rect x="9.5" y="11.5" width="2" height="7" fill="#16202A" />
              <rect x="13" y="11.5" width="2" height="7" fill="#16202A" />
              <rect x="16.5" y="11.5" width="2" height="7" fill="#16202A" />
              <rect x="3" y="19.5" width="18" height="2.2" rx="1" fill="#16202A" />
            </svg>
            <span>CHEIRAP</span>
          </button>

          {/* Desktop Page Links */}
          <nav aria-label="Primary navigation">
            <ul className="cheirap-nav-links">
              {NAV_ITEMS.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`cheirap-nav-link ${activePage === item.id ? 'active' : ''}`}
                    onClick={() => navigateToPage(item.id)}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          {/* Single External Repository Link */}
          <div className="cheirap-nav-actions">
            <a
              href={githubUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-github"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.06 11.06 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
              <span>GitHub</span>
            </a>
          </div>

          {/* Mobile Hamburger Button */}
          <button
            type="button"
            className="cheirap-mobile-toggle"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>

        {/* Mobile Navigation Drawer */}
        <div className={`cheirap-mobile-drawer ${mobileMenuOpen ? 'open' : ''}`}>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`cheirap-nav-link mobile-nav-btn ${activePage === item.id ? 'active' : ''}`}
              onClick={() => navigateToPage(item.id)}
            >
              {item.label}
            </button>
          ))}
          <a
            href={githubUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-github mobile-github-link"
          >
            GitHub Repository
          </a>
        </div>
      </header>

      {/* ================= MAIN PAGE ROUTER ================= */}
      <main className="cheirap-container cheirap-main">
        {/* VIEW 1: CLEAN HERO HOME PAGE */}
        {activePage === 'home' && (
          <section className="cheirap-hero">
            <div className="cheirap-hero-copy">
              <div className="cheirap-eyebrow-pill">
                Multi-Agent AI Debate Arena • Built for Human Perspective
              </div>

              <h1 className="cheirap-title">
                <span className="cheirap-title-brand">CHEIRAP</span>
                <span className="cheirap-title-tagline">
                  Where AI Agents{' '}
                  <span className="cheirap-title-gold">Challenge Ideas.</span>
                </span>
              </h1>

              <p className="cheirap-subtitle">
                Helping people think deeply, see every side, and weigh the truth
                together. Drop any topic and watch specialized AI thinkers
                research real facts and argue both sides fairly.
              </p>

              {/* Focused Action Row (No Repeated Buttons) */}
              <div className="cheirap-cta-row">
                <button
                  type="button"
                  className="btn-primary-hero"
                  onClick={onEnterPlayground}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <path d="M3 2.5L13.5 8L3 13.5V2.5Z" />
                  </svg>
                  <span>Enter Playground</span>
                </button>

                {onWatchDemo && (
                  <button
                    type="button"
                    className="btn-secondary-hero"
                    onClick={onWatchDemo}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <path d="M3.5 2.75L13 8L3.5 13.25V2.75Z" strokeLinejoin="round" />
                    </svg>
                    <span>Watch Live Demo</span>
                  </button>
                )}
              </div>

              <p className="cheirap-trust-note">
                Free to try • Real-time web citations • Structured AI jury
              </p>
            </div>

            {/* Right Editorial Illustration */}
            <div className="cheirap-hero-visual">
              {!imgFailed ? (
                <img
                  src={illustrationSrc}
                  alt="Editorial debate arena showing human Pro and Con speakers, a judge, and helpful AI companions"
                  className="cheirap-illustration-img"
                  onError={() => setImgFailed(true)}
                />
              ) : (
                <svg
                  viewBox="0 0 560 400"
                  className="cheirap-illustration-img"
                  role="img"
                  aria-label="CHEIRAP Editorial Debate Hall"
                >
                  <path d="M60 115 L280 35 L500 115 Z" fill="#F4EAD8" stroke="#9C8463" strokeWidth="2.5" />
                  <rect x="75" y="115" width="410" height="32" fill="#EFE2CA" stroke="#9C8463" strokeWidth="2" />
                  <text x="280" y="137" textAnchor="middle" fill="#6D5333" fontFamily="Georgia, serif" fontSize="18" fontWeight="700" letterSpacing="4">
                    CHEIRAP
                  </text>
                  <rect x="95" y="147" width="24" height="175" fill="#F6EFE2" stroke="#B6A080" strokeWidth="2" />
                  <rect x="441" y="147" width="24" height="175" fill="#F6EFE2" stroke="#B6A080" strokeWidth="2" />
                  <rect x="135" y="158" width="290" height="44" rx="6" fill="#FFFDF8" stroke="#C5B090" strokeWidth="1.8" />
                  <text x="280" y="177" textAnchor="middle" fill="#16202A" fontFamily="sans-serif" fontSize="12" fontWeight="700">
                    Today&apos;s Debate:
                  </text>
                  <text x="280" y="193" textAnchor="middle" fill="#4A5568" fontFamily="sans-serif" fontSize="10.5">
                    How should cities balance green space with housing?
                  </text>
                  <rect x="85" y="218" width="64" height="28" rx="14" fill="#3B7A57" />
                  <text x="117" y="236" textAnchor="middle" fill="#FFFFFF" fontFamily="sans-serif" fontSize="13" fontWeight="700">Pro</text>
                  <rect x="72" y="278" width="110" height="75" rx="6" fill="#A67449" stroke="#5D3E22" strokeWidth="2" />
                  <rect x="215" y="262" width="130" height="92" rx="6" fill="#9A663B" stroke="#5D3E22" strokeWidth="2" />
                  <circle cx="280" cy="308" r="22" fill="none" stroke="#F4D59E" strokeWidth="2" />
                  <rect x="411" y="218" width="64" height="28" rx="14" fill="#B84A39" />
                  <text x="443" y="236" textAnchor="middle" fill="#FFFFFF" fontFamily="sans-serif" fontSize="13" fontWeight="700">Con</text>
                  <rect x="378" y="278" width="110" height="75" rx="6" fill="#A67449" stroke="#5D3E22" strokeWidth="2" />
                </svg>
              )}
            </div>
          </section>
        )}

        {/* VIEW 2: DEDICATED ABOUT SECTION PAGE */}
        {activePage === 'about' && (
          <section className="cheirap-subpage" aria-labelledby="about-page-heading">
            <div className="subpage-header">
              <span className="cheirap-eyebrow-pill">About CHEIRAP</span>
              <h1 id="about-page-heading" className="subpage-title">
                Designed to Help Humans Think Outside{' '}
                <span className="cheirap-title-gold">Echo Chambers.</span>
              </h1>
              <p className="subpage-lead">
                Most online feeds reward one-sided certainty. CHEIRAP creates a
                calm, structured arena where opposing AI agents test ideas against
                live evidence—so you can see the strongest case for every side
                before forming your own judgment.
              </p>
            </div>

            <div className="about-grid">
              <article className="editorial-card">
                <h2 className="editorial-card-title">Why Structured Debate?</h2>
                <p className="editorial-card-body">
                  When a single AI answers a controversial question, it often
                  smooths over real trade-offs. Separating Affirmative (Pro) and
                  Negative (Con) advocates forces each viewpoint to defend its
                  assumptions across multiple rounds.
                </p>
              </article>

              <article className="editorial-card">
                <h2 className="editorial-card-title">Transparent Reasoning</h2>
                <p className="editorial-card-body">
                  Every round is backed by live web research and evaluated by an
                  independent AI Judge using clear scoring criteria—showing you
                  not just who scored higher, but why.
                </p>
              </article>

              <article className="editorial-card">
                <h2 className="editorial-card-title">Human Perspective First</h2>
                <p className="editorial-card-body">
                  AI agents do the heavy lifting of gathering sources and
                  structuring counterarguments, while you remain in the driver&apos;s
                  seat—listening via voice playback, reading transcripts, or
                  exporting full debate briefs.
                </p>
              </article>
            </div>

            <div className="subpage-footer-nav">
              <button
                type="button"
                className="btn-secondary-hero"
                onClick={() => navigateToPage('features')}
              >
                Explore Features →
              </button>
              <button
                type="button"
                className="btn-primary-hero"
                onClick={onEnterPlayground}
              >
                Enter Playground
              </button>
            </div>
          </section>
        )}

        {/* VIEW 3: DEDICATED FEATURES SECTION PAGE */}
        {activePage === 'features' && (
          <section className="cheirap-subpage" aria-labelledby="features-page-heading">
            <div className="subpage-header">
              <span className="cheirap-eyebrow-pill">Platform Capabilities</span>
              <h1 id="features-page-heading" className="subpage-title">
                Everything You Need for{' '}
                <span className="cheirap-title-gold">Balanced Analysis.</span>
              </h1>
              <p className="subpage-lead">
                Built with live search pipelines, multi-round agent memory,
                spoken audio playback, and exportable transcripts.
              </p>
            </div>

            <div className="features-grid">
              <article className="editorial-card">
                <div className="feature-badge-icon mini-icon-sage" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M9 3h6M10 3v5.5L5.5 17A2 2 0 0 0 7.2 20h9.6a2 2 0 0 0 1.7-3L14 8.5V3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <h2 className="editorial-card-title">Evidence-Based Arguments</h2>
                <p className="editorial-card-body">
                  Agents ground their opening statements and rebuttals in
                  extracted facts rather than vague talking points, directly
                  addressing the opposing side&apos;s strongest claims.
                </p>
              </article>

              <article className="editorial-card">
                <div className="feature-badge-icon mini-icon-sand" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M12 3L3 8l9 5 9-5-9-5ZM3 12.5l9 5 9-5M3 17l9 5 9-5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <h2 className="editorial-card-title">Multi-Agent Perspectives</h2>
                <p className="editorial-card-body">
                  Configure 1 to 5 debate rounds between Affirmative and Negative
                  agents, watching arguments evolve and sharpen in real time via
                  live streaming.
                </p>
              </article>

              <article className="editorial-card">
                <div className="feature-badge-icon mini-icon-teal" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="11" cy="11" r="6.5" />
                    <path d="M16 16l4.5 4.5" strokeLinecap="round" />
                  </svg>
                </div>
                <h2 className="editorial-card-title">Real Web Research</h2>
                <p className="editorial-card-body">
                  Toggle live web search and customize source depth before each
                  debate so both sides draw from fresh, real-world context.
                </p>
              </article>

              <article className="editorial-card">
                <div className="feature-badge-icon mini-icon-gold" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M12 3v18M5 7h14M5 7l-2.5 5h5L5 7ZM19 7l-2.5 5h5L19 7ZM8 21h8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <h2 className="editorial-card-title">Structured Judgment &amp; Audio</h2>
                <p className="editorial-card-body">
                  Listen hands-free with sequential browser voice synthesis,
                  review the AI Judge&apos;s rubric scores, and export clean TXT,
                  Markdown, or PDF debate scripts.
                </p>
              </article>
            </div>

            <div className="subpage-footer-nav">
              <button
                type="button"
                className="btn-secondary-hero"
                onClick={() => navigateToPage('how-it-works')}
              >
                See How It Works →
              </button>
              <button
                type="button"
                className="btn-primary-hero"
                onClick={onEnterPlayground}
              >
                Enter Playground
              </button>
            </div>
          </section>
        )}

        {/* VIEW 4: DEDICATED HOW IT WORKS SECTION PAGE */}
        {activePage === 'how-it-works' && (
          <section className="cheirap-subpage" aria-labelledby="how-page-heading">
            <div className="subpage-header">
              <span className="cheirap-eyebrow-pill">Three-Stage Pipeline</span>
              <h1 id="how-page-heading" className="subpage-title">
                From Open Question to{' '}
                <span className="cheirap-title-gold">Reasoned Verdict.</span>
              </h1>
              <p className="subpage-lead">
                Every topic you enter moves through three transparent stages in
                real time.
              </p>
            </div>

            <div className="steps-timeline">
              <article className="editorial-card step-card">
                <div className="step-card-top">
                  <div className="step-circle step-circle-research" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8Z" />
                    </svg>
                  </div>
                  <span className="step-number">Step 01</span>
                </div>
                <h2 className="editorial-card-title">Topic Analysis &amp; Research</h2>
                <p className="editorial-card-body">
                  CHEIRAP frames your question into a balanced motion and
                  searches reliable web sources so both debaters start from a
                  shared factual foundation.
                </p>
              </article>

              <article className="editorial-card step-card">
                <div className="step-card-top">
                  <div className="step-circle step-circle-debate" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="9" cy="8" r="3" />
                      <circle cx="16" cy="9" r="2.5" />
                      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M14.5 19c0-2.2 1.7-3.8 4-3.8 1.4 0 2.5.6 3.2 1.6" strokeLinecap="round" />
                    </svg>
                  </div>
                  <span className="step-number">Step 02</span>
                </div>
                <h2 className="editorial-card-title">Multi-Round Pro vs. Con Debate</h2>
                <p className="editorial-card-body">
                  The Affirmative and Negative agents take turns presenting
                  arguments and direct rebuttals round by round, streamed live
                  with optional text-to-speech narration.
                </p>
              </article>

              <article className="editorial-card step-card">
                <div className="step-card-top">
                  <div className="step-circle step-circle-judge" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M8 4h8v6a4 4 0 0 1-8 0V4ZM6 6H4a2 2 0 0 0 0 4h2M18 6h2a2 2 0 0 1 0 4h-2M12 14v5M8 21h8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <span className="step-number">Step 03</span>
                </div>
                <h2 className="editorial-card-title">Structured Jury Evaluation</h2>
                <p className="editorial-card-body">
                  Once the final round concludes, the AI Judge evaluates logic,
                  evidence quality, and rebuttal strength—delivering a clear
                  score breakdown and written reasoning.
                </p>
              </article>
            </div>

            <div className="subpage-footer-nav">
              <button
                type="button"
                className="btn-primary-hero"
                onClick={onEnterPlayground}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M3 2.5L13.5 8L3 13.5V2.5Z" />
                </svg>
                <span>Start Your First Debate</span>
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}