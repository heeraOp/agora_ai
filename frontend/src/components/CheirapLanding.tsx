import { useEffect, useState } from 'react';
import './CheirapLanding.css';

type LandingPage = 'home' | 'about' | 'features' | 'how-it-works';

interface NavItem {
  id: LandingPage;
  label: string;
}

interface AboutPillar {
  title: string;
  badge: string;
  body: string;
}

interface FeatureCardItem {
  title: string;
  tag: string;
  body: string;
  dotColor: 'sage' | 'gold' | 'teal' | 'amber';
}

interface WorkflowStep {
  step: string;
  title: string;
  subtitle: string;
  body: string;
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

const ABOUT_PILLARS: AboutPillar[] = [
  {
    badge: 'Orchestrated Stages',
    title: 'Not Just “Two Bots Chatting”',
    body: 'CHEIRAP separates topic normalization, web research planning, multi-round argumentation, and final judging into distinct LangGraph stages—so every step is structured and inspectable.',
  },
  {
    badge: 'Deterministic Scoring',
    title: 'Verdicts Backed by Math, Not Vibes',
    body: 'Instead of letting an AI pick a winner freely, CHEIRAP validates rubric scores in Python, audits every cited URL against retrieved evidence, and flags supported or contradicted claims.',
  },
  {
    badge: 'Built for Reliability',
    title: 'Hardened Against Noise & Injection',
    body: 'User motions and scraped web passages are sanitized and isolated as untrusted data to prevent prompt injection, while session-pinned models and event replay keep live demos resilient.',
  },
];

const FEATURE_CARDS: FeatureCardItem[] = [
  {
    tag: 'Pre-Debate Framing',
    title: 'Neutral Topic Analyst',
    body: 'Before any agent speaks, CHEIRAP sanitizes the motion (up to 500 characters) and builds a structured TopicBrief defining key terms, scope assumptions, and Affirmative vs. Negative burdens.',
    dotColor: 'gold',
  },
  {
    tag: 'LangGraph StateGraph',
    title: '1–5 Round Multi-Agent Debate',
    body: 'Affirmative (Pro) and Negative (Con) agents share a synchronized DebateState—exchanging opening arguments and direct rebuttals across 1 to 5 configurable rounds.',
    dotColor: 'sage',
  },
  {
    tag: 'Tavily • DuckDuckGo • Firecrawl',
    title: 'Budgeted Evidence Pipeline',
    body: 'Plans targeted queries across background, pro, con, and verification buckets (capped at 12 queries per debate), deduplicating canonical URLs into a shared EvidenceRegistry.',
    dotColor: 'teal',
  },
  {
    tag: '100-Point Rubric',
    title: 'Auditable AI Judge & Citation Audit',
    body: 'Scores both sides across Evidence Quality (25), Factual Accuracy (25), Logic (20), Rebuttal (15), Completeness (10), and Citation Integrity (5) with point-by-point comparisons.',
    dotColor: 'amber',
  },
  {
    tag: 'Real-Time SSE',
    title: 'Live Streaming & Session Recovery',
    body: 'Streams status, research telemetry, messages, and verdicts in real time. Refreshing the browser reconnects cleanly, and a Judge-only retry lets you re-evaluate without re-running rounds.',
    dotColor: 'teal',
  },
  {
    tag: 'UX & Portability',
    title: 'Voice Narration, Model Switch & Exports',
    body: 'Listen hands-free with queued per-agent voice synthesis, switch between Ollama, NVIDIA NIM, OpenRouter, or GLM/Z.AI when idle, and download scripts as PDF, Markdown, or TXT.',
    dotColor: 'gold',
  },
];

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    step: 'Step 01',
    title: 'Topic Normalization',
    subtitle: 'Sanitize & Frame Motion',
    body: 'Your prompt is cleaned, length-checked, and turned into a neutral TopicBrief with clear definitions, scope notes, and balanced burdens of proof.',
  },
  {
    step: 'Step 02',
    title: 'Planned Evidence Research',
    subtitle: 'Search, Extract & Dedupe',
    body: 'The ResearchPlanner runs deduplicated queries via Tavily, DuckDuckGo, and Firecrawl—storing verified passages in an EvidenceRegistry while blocking prompt injections.',
  },
  {
    step: 'Step 03',
    title: 'Multi-Round Pro vs. Con',
    subtitle: 'Live Streamed Arguments',
    body: 'Affirmative and Negative agents alternate across 1–5 rounds, citing gathered sources and rebutting each other live over Server-Sent Events with optional speech output.',
  },
  {
    step: 'Step 04',
    title: 'Deterministic Audit & Verdict',
    subtitle: '100-Point Rubric & Export',
    body: 'The AI Judge reviews the full transcript and evidence dossier, Python verifies citation integrity and totals, and you can export the complete brief as PDF, MD, or TXT.',
  },
];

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
      {/* ================= TOP NAVIGATION ================= */}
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
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.06 11.06 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
              <span>View My GitHub Profile</span>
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

              {/* Focused Action Row */}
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
                Structured, Inspectable Debate —{' '}
                <span className="cheirap-title-gold">Harder to Fake.</span>
              </h1>
              <p className="subpage-lead">
                CHEIRAP turns any open question into a structured, evidence-aware
                debate between specialized AI agents and an auditable judge—built
                for critical thinking, live demos, and transparent evaluation.
              </p>
            </div>

            <div className="about-grid">
              {ABOUT_PILLARS.map((pillar) => (
                <article key={pillar.title} className="editorial-card">
                  <span className="card-mini-tag">{pillar.badge}</span>
                  <h2 className="editorial-card-title">{pillar.title}</h2>
                  <p className="editorial-card-body">{pillar.body}</p>
                </article>
              ))}
            </div>

            <div className="tech-stack-banner">
              <span className="tech-stack-label">Architecture Stack:</span>
              <div className="tech-stack-pills">
                <span>React + TypeScript + Vite</span>
                <span>FastAPI + LangGraph</span>
                <span>Ollama • NVIDIA NIM • OpenRouter • Z.AI</span>
                <span>Tavily • DuckDuckGo • Firecrawl</span>
              </div>
            </div>

            <div className="subpage-footer-nav">
              <button
                type="button"
                className="btn-secondary-hero"
                onClick={() => navigateToPage('features')}
              >
                Explore 6 Core Features →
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
              <span className="cheirap-eyebrow-pill">Engine Capabilities</span>
              <h1 id="features-page-heading" className="subpage-title">
                Built for Evidence, Resilience &amp;{' '}
                <span className="cheirap-title-gold">Auditability.</span>
              </h1>
              <p className="subpage-lead">
                Every layer—from query budgeting and URL deduplication to
                deterministic rubric math—is engineered to keep debates grounded
                and transparent.
              </p>
            </div>

            <div className="features-grid">
              {FEATURE_CARDS.map((feat) => (
                <article key={feat.title} className="editorial-card">
                  <div className="feature-card-header">
                    <span className={`feature-dot dot-${feat.dotColor}`} aria-hidden="true" />
                    <span className="card-mini-tag">{feat.tag}</span>
                  </div>
                  <h2 className="editorial-card-title">{feat.title}</h2>
                  <p className="editorial-card-body">{feat.body}</p>
                </article>
              ))}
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
              <span className="cheirap-eyebrow-pill">End-to-End Pipeline</span>
              <h1 id="how-page-heading" className="subpage-title">
                From User Motion to{' '}
                <span className="cheirap-title-gold">Auditable Verdict.</span>
              </h1>
              <p className="subpage-lead">
                Watch how your topic flows through LangGraph nodes and streams
                live to your browser in four clear stages.
              </p>
            </div>

            <div className="steps-timeline steps-four-col">
              {WORKFLOW_STEPS.map((item) => (
                <article key={item.step} className="editorial-card step-card">
                  <div className="step-card-top">
                    <span className="step-number">{item.step}</span>
                    <span className="step-sub-badge">{item.subtitle}</span>
                  </div>
                  <h2 className="editorial-card-title">{item.title}</h2>
                  <p className="editorial-card-body">{item.body}</p>
                </article>
              ))}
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
                <span>Launch Debate Playground</span>
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}